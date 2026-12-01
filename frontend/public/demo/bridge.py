"""브라우저(Pyodide) 안에서 FastAPI 앱을 그대로 실행하기 위한 브리지.

GitHub Pages 같은 정적 호스팅에서는 서버를 띄울 수 없으므로, backend/app 의 FastAPI 앱을
웹 워커 안의 Pyodide(WebAssembly Python)에서 실행하고, 프론트엔드의 API 호출을 ASGI 호출로 전달한다.
- 스레드가 없으므로 anyio 스레드풀 호출을 같은 스레드에서 직접 실행하도록 바꾼다.
- 백그라운드 시뮬레이터 스레드 대신 워커가 주기적으로 simulator.tick() 을 호출한다.
- SSE(/api/live) 대신 허브 큐를 drain() 으로 비워 프론트에 전달한다.
"""
import json
import os

os.environ["SIM_ENABLED"] = "0"
os.environ["DATABASE_PATH"] = "/tmp/safety.db"
os.environ.setdefault("APP_SECRET", "pages-demo-secret")

import anyio.to_thread


async def _run_sync(func, *args, **kwargs):
    return func(*args)


anyio.to_thread.run_sync = _run_sync

from app import core, seed, simulator  # noqa: E402
from app.main import app  # noqa: E402

_queues = []
_started = False


def startup():
    global _started
    if _started:
        return True
    core.init_schema()
    seed.seed()
    _started = True
    return True


async def handle(req_json):
    req = json.loads(req_json)
    path, _, query = req["path"].partition("?")
    body = json.dumps(req["body"]).encode() if req.get("body") is not None else b""
    headers = [(b"host", b"demo.local")]
    if body:
        headers += [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]
    if req.get("token"):
        headers.append((b"authorization", ("Bearer " + req["token"]).encode()))
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": req["method"],
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "query_string": query.encode(),
        "headers": headers,
        "server": ("demo.local", 80),
        "client": ("127.0.0.1", 0),
        "root_path": "",
    }
    state = {"sent": False}

    async def receive():
        if not state["sent"]:
            state["sent"] = True
            return {"type": "http.request", "body": body, "more_body": False}
        return {"type": "http.disconnect"}

    out = {"status": 500, "body": b""}

    async def send(msg):
        if msg["type"] == "http.response.start":
            out["status"] = msg["status"]
        elif msg["type"] == "http.response.body":
            out["body"] += msg.get("body", b"")

    await app(scope, receive, send)
    return json.dumps({"status": out["status"], "body": out["body"].decode("utf-8")})


def subscribe(site_id, role, worker_id):
    for q in _queues:
        core.hub.unsubscribe(q)
    _queues.clear()
    q, _ = core.hub.subscribe(site_id, role, worker_id)
    _queues.append(q)
    return True


def drain():
    out = []
    for q in _queues:
        while True:
            try:
                out.append(q.get_nowait())
            except Exception:
                break
    return json.dumps(out, ensure_ascii=False)


def tick():
    try:
        simulator.tick()
    except Exception as e:  # noqa: BLE001
        print("[demo tick] error:", e)
    return True
