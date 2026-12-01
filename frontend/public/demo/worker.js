/* 데모 워커: 브라우저 안(Pyodide)에서 FastAPI 백엔드를 실행한다. (GitHub Pages 배포용) */
const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v0.27.7/full/";
importScripts(PYODIDE + "pyodide.js");

let py = null;
let bridge = null;
let tickTimer = null;

const post = (m) => self.postMessage(m);
const status = (text) => post({ type: "status", text });

async function init(base) {
  status("Python 런타임을 불러오는 중...");
  py = await loadPyodide({ indexURL: PYODIDE });
  status("패키지를 불러오는 중...");
  await py.loadPackage(["micropip", "sqlite3", "pydantic", "hashlib"]);
  status("FastAPI를 설치하는 중...");
  await py.runPythonAsync("import micropip\nawait micropip.install(['fastapi==0.115.6'])");
  status("백엔드 코드를 준비하는 중...");
  const manifest = await (await fetch(base + "/py/manifest.json", { cache: "no-store" })).json();
  py.FS.mkdirTree("/home/pyodide/backend/app");
  for (const f of manifest.files) {
    const txt = await (await fetch(base + "/py/" + f, { cache: "no-store" })).text();
    py.FS.writeFile("/home/pyodide/backend/" + f, txt, { encoding: "utf8" });
  }
  const bridgeSrc = await (await fetch(base + "/bridge.py", { cache: "no-store" })).text();
  py.FS.writeFile("/home/pyodide/backend/demo_bridge.py", bridgeSrc, { encoding: "utf8" });
  await py.runPythonAsync("import sys\nsys.path.insert(0, '/home/pyodide/backend')\nimport demo_bridge");
  bridge = py.pyimport("demo_bridge");
  status("가상 현장 데이터를 만드는 중... (처음 한 번, 약 10~30초)");
  bridge.startup();
  // 서버 스레드가 없으므로 시나리오 재생·시뮬레이션 공급·경보 승격을 1초마다 직접 구동한다.
  tickTimer = setInterval(() => {
    try {
      bridge.tick();
    } catch (e) {
      /* 무시 */
    }
  }, 1000);
  status("준비 완료");
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === "init") {
      await init(m.base);
      post({ type: "ready" });
    } else if (m.type === "req") {
      const out = await bridge.handle(JSON.stringify(m.req));
      post({ type: "res", id: m.id, result: JSON.parse(out) });
    } else if (m.type === "subscribe") {
      bridge.subscribe(m.site_id, m.role, m.worker_id || null);
      post({ type: "res", id: m.id, result: true });
    } else if (m.type === "drain") {
      post({ type: "res", id: m.id, result: JSON.parse(bridge.drain()) });
    }
  } catch (err) {
    if (m.type === "init") post({ type: "error", text: String(err && err.message ? err.message : err) });
    else post({ type: "res", id: m.id, error: String(err && err.message ? err.message : err) });
  }
};
