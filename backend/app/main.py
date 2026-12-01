"""FastAPI 진입점. 얇은 라우트 계층이며 업무 로직은 services/reports/simulator에 있다."""
from __future__ import annotations

import asyncio
import json
import queue
from contextlib import asynccontextmanager
from typing import Any, Callable

from fastapi import Body, Depends, FastAPI, Header, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse

from . import core, reports, seed, services, simulator
from .core import one, rows
from .services import ApiError


@asynccontextmanager
async def lifespan(app: FastAPI):
    core.init_schema()
    seed.seed()
    if core.SIM_ENABLED:
        simulator.start_background()
    yield
    simulator.stop_background()


app = FastAPI(title="건설현장 웨어러블 AI 예방형 안전관리 API", version="0.1.0-mvp", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=core.CORS_ORIGINS,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(ApiError)
async def api_error_handler(_: Request, e: ApiError):
    return JSONResponse(status_code=e.status, content={"error": {"code": e.code, "message": e.message, "fields": e.fields}})


def current_user(authorization: str | None = Header(default=None)) -> dict:
    token = authorization.split(" ", 1)[1] if authorization and authorization.lower().startswith("bearer ") else None
    with core.db() as c:
        return services.user_from_token(c, token)


def run(fn: Callable, user: dict | None, *args, **kwargs):
    with core.db() as c:
        return fn(c, user, *args, **kwargs) if user is not None else fn(c, *args, **kwargs)


U = Depends(current_user)


# ------------------------------------------------------------------ 기본
@app.get("/api/health")
def health():
    return {"ok": True, "mode": "rule_based", "sim_enabled": core.SIM_ENABLED}


@app.post("/api/auth/login")
def login(body: dict = Body(...)):
    with core.db() as c:
        return services.authenticate(c, str(body.get("username", "")), str(body.get("password", "")))


@app.get("/api/me")
def get_me(user: dict = U):
    return run(services.me, user)


@app.get("/api/live")
async def live(token: str = Query(...)):
    with core.db() as c:
        user = services.user_from_token(c, token)
    q, _ = core.hub.subscribe(user["site_id"], user["role"], user.get("worker_id"))

    async def gen():
        try:
            yield "retry: 3000\n\n"
            yield f"data: {json.dumps({'type': 'ready'})}\n\n"
            while True:
                try:
                    evt = await asyncio.to_thread(q.get, True, 5)
                except queue.Empty:
                    yield ": keepalive\n\n"
                    continue
                yield f"data: {json.dumps(evt, ensure_ascii=False)}\n\n"
        finally:
            core.hub.unsubscribe(q)

    return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


# ------------------------------------------------------------------ 대시보드 / 예방
@app.get("/api/dashboard")
def dashboard(trade: str | None = None, zone: str | None = None, status: str | None = None, q: str | None = None, range: str = "1h", user: dict = U):
    return run(reports.dashboard, user, trade, zone, status, q, range)


@app.get("/api/prevention/workers")
def prevention_workers(trade: str | None = None, zone: str | None = None, work_state: str | None = None, q: str | None = None, status: str | None = None, user: dict = U):
    return run(reports.prevention_list, user, trade, zone, work_state, q, status)


@app.get("/api/zones")
def zones(user: dict = U):
    return run(reports.list_zones, user)


# ------------------------------------------------------------------ 작업자
@app.get("/api/workers")
def workers(trade: str | None = None, zone: str | None = None, status: str | None = None, work_state: str | None = None, q: str | None = None, sensor: str | None = None, user: dict = U):
    return run(services.list_workers, user, trade, zone, status, work_state, q, sensor)


@app.get("/api/workers/{worker_id}")
def worker(worker_id: str, user: dict = U):
    return run(services.get_worker, user, worker_id)


@app.get("/api/workers/{worker_id}/signals")
def worker_signals(worker_id: str, minutes: int = 60, user: dict = U):
    return run(reports.signals, user, worker_id, minutes)


@app.get("/api/workers/{worker_id}/risk-trend")
def worker_risk_trend(worker_id: str, minutes: int = 30, user: dict = U):
    return run(reports.risk_trend, user, worker_id, minutes)


@app.get("/api/workers/{worker_id}/manual-entries")
def manual_entries(worker_id: str, user: dict = U):
    return run(reports.manual_history, user, worker_id)


@app.delete("/api/workers/{worker_id}/manual-entries/{batch_id}")
def manual_entry_delete(worker_id: str, batch_id: str, user: dict = U):
    return run(reports.delete_manual_batch, user, worker_id, batch_id)


@app.post("/api/workers/{worker_id}/sos")
def worker_sos(worker_id: str, user: dict = U):
    return run(services.create_sos, user, worker_id)


@app.post("/api/workers/{worker_id}/response")
def worker_response(worker_id: str, body: dict = Body(...), user: dict = U):
    return run(services.worker_response, user, worker_id, str(body.get("response", "")))


@app.post("/api/workers/{worker_id}/check-request")
def worker_check_request(worker_id: str, user: dict = U):
    return run(services.check_request, user, worker_id)


# ------------------------------------------------------------------ 수동 센서 입력
@app.post("/api/manual-sensor-entries")
def manual_entry(body: dict = Body(...), user: dict = U):
    services.require(user, "manual.write")
    with core.db() as c:
        out = services.ingest(
            c,
            user["site_id"],
            str(body.get("worker_id", "")),
            body.get("readings") or {},
            str(body.get("work_state", "")),
            "manual",
            actor=user,
            batch_id=body.get("client_request_id") or None,
            measured_at=body.get("measured_at") or None,
        )
        if not out["duplicate"]:
            services.audit(c, user, "manual_entry.create", "worker", body.get("worker_id"), {"batch": out["batch_id"]})
        return out


@app.post("/api/sensor-batches")
def sensor_batches():
    raise ApiError(501, "게이트웨이 센서 일괄 수신은 현장 실증 단계(P1)에서 구현합니다. 현재는 수동 입력과 시나리오 재생만 지원합니다.", "not_implemented")


# ------------------------------------------------------------------ 경보
@app.get("/api/alerts")
def alerts(status: str | None = None, severity: str | None = None, trade: str | None = None, zone: str | None = None, assignee: str | None = None,
           date_from: str | None = None, date_to: str | None = None, worker_id: str | None = None, user: dict = U):
    return run(services.list_alerts, user, status, severity, trade, zone, assignee, date_from, date_to, worker_id)


@app.get("/api/alerts/{alert_id}")
def alert_detail(alert_id: str, user: dict = U):
    return run(services.get_alert, user, alert_id)


@app.post("/api/alerts/{alert_id}/acknowledge")
def alert_ack(alert_id: str, user: dict = U):
    return run(services.acknowledge, user, alert_id)


@app.patch("/api/alerts/{alert_id}")
def alert_patch(alert_id: str, body: dict = Body(...), user: dict = U):
    with core.db() as c:
        if "assignee_id" in body:
            return services.assign(c, user, alert_id, str(body["assignee_id"]))
        st = body.get("status")
        if st == "inspecting":
            return services.start_inspection(c, user, alert_id)
        if st == "acknowledged":
            return services.acknowledge(c, user, alert_id)
        if st == "done":
            return services.complete(c, user, alert_id)
        raise ApiError(422, "변경할 상태 또는 담당자를 지정해 주세요.", "validation")


@app.post("/api/alerts/{alert_id}/inspections")
def alert_inspection(alert_id: str, body: dict = Body(...), user: dict = U):
    return run(services.save_inspection, user, alert_id, str(body.get("label", "")), str(body.get("notes", "")), str(body.get("action", "")), body.get("photo_name"))


@app.post("/api/alerts/{alert_id}/recheck")
def alert_recheck(alert_id: str, body: dict = Body(...), user: dict = U):
    return run(services.recheck, user, alert_id, str(body.get("result", "")), str(body.get("note", "")))


@app.post("/api/alerts/{alert_id}/complete")
def alert_complete(alert_id: str, user: dict = U):
    return run(services.complete, user, alert_id)


@app.get("/api/risk-events")
def risk_events(user: dict = U):
    services.require(user, "alerts.read")
    with core.db() as c:
        return rows(c, "SELECT * FROM risk_events WHERE site_id=? ORDER BY id DESC LIMIT 200", (user["site_id"],))


@app.post("/api/risk-events/{event_id}/interventions")
def risk_event_intervention(event_id: int, body: dict = Body(...), user: dict = U):
    services.require(user, "alerts.handle")
    with core.db() as c:
        ev = one(c, "SELECT * FROM risk_events WHERE id=? AND site_id=?", (event_id, user["site_id"]))
        if not ev or not ev["alert_id"]:
            raise ApiError(404, "위험 이벤트를 찾을 수 없습니다.", "not_found")
        services._timeline(c, user["site_id"], ev["alert_id"], "intervention", str(body.get("action", "")), user, outcome=body.get("outcome"))
        services.audit(c, user, "risk_event.intervention", "risk_event", event_id)
        return {"ok": True}


@app.get("/api/notifications")
def notifications(user: dict = U):
    return run(services.notifications, user)


@app.post("/api/notifications/{nid}/read")
def notification_read(nid: int, user: dict = U):
    with core.db() as c:
        c.execute("UPDATE notifications SET acknowledged_at=COALESCE(acknowledged_at,?) WHERE id=? AND site_id=?", (core.now_iso(), nid, user["site_id"]))
    return {"ok": True}


# ------------------------------------------------------------------ 기준 프로필
@app.get("/api/sensor-threshold-profiles")
def profiles(trade: str | None = None, work_state: str | None = None, placement: str | None = None, user: dict = U):
    return run(reports.list_profiles, user, trade, work_state, placement)


@app.get("/api/sensor-threshold-profiles/combos")
def profile_combos(user: dict = U):
    return run(reports.profile_combos, user)


@app.put("/api/sensor-threshold-profiles/bulk")
def profile_bulk(body: dict = Body(...), user: dict = U):
    return run(reports.bulk_update_profiles, user, body.get("updates") or [], str(body.get("reason", "")))


@app.post("/api/sensor-threshold-profiles/clone")
def profile_clone(body: dict = Body(...), user: dict = U):
    return run(reports.clone_profiles, user, str(body.get("from_trade", "")), str(body.get("from_state", "")), str(body.get("to_trade", "")), str(body.get("to_state", "")), str(body.get("reason", "")))


@app.put("/api/sensor-threshold-profiles/{pid}")
def profile_update(pid: int, body: dict = Body(...), user: dict = U):
    return run(reports.update_profile, user, pid, body.get("min_value"), body.get("max_value"), str(body.get("reason", "")), body.get("active"))


@app.get("/api/sensor-threshold-profiles/{pid}/history")
def profile_history(pid: int, user: dict = U):
    return run(reports.profile_history, user, pid)


# ------------------------------------------------------------------ 학습 / 통계 / 설정
@app.get("/api/learning/status")
def learning_status(user: dict = U):
    return run(reports.learning_status, user)


@app.get("/api/learning/records")
def learning_records(review_status: str | None = None, trade: str | None = None, label: str | None = None, source: str | None = None, user: dict = U):
    return run(reports.learning_records, user, review_status, trade, label, source)


@app.patch("/api/learning/records/{rid}")
def learning_review(rid: int, body: dict = Body(...), user: dict = U):
    return run(reports.review_record, user, rid, str(body.get("decision", "")), body.get("label"), str(body.get("note", "")))


@app.get("/api/analytics")
def analytics(days: int = 14, user: dict = U):
    return run(reports.analytics, user, max(1, min(days, 90)))


@app.put("/api/analytics/effect-inputs")
def effect_inputs(body: dict = Body(...), user: dict = U):
    return run(reports.save_effect_inputs, user, body)


@app.get("/api/settings")
def get_settings(user: dict = U):
    services.require(user, "settings.read")
    with core.db() as c:
        return {"settings": services.get_settings(c, user["site_id"]), "disclaimer": "경보 임계값과 정상 기준은 검증되지 않은 시연용 설정입니다."}


@app.patch("/api/settings")
def patch_settings(body: dict = Body(...), user: dict = U):
    with core.db() as c:
        return {"settings": reports.update_settings(c, user, body)}


@app.get("/api/users")
def users(user: dict = U):
    return run(reports.list_users, user)


@app.get("/api/audit-logs")
def audit_logs(user: dict = U):
    return run(reports.audit_logs, user)


# ------------------------------------------------------------------ 시나리오
@app.get("/api/scenarios")
def scenarios_list(user: dict = U):
    services.require(user, "scenario.run")
    from . import scenarios as sc

    return {"items": sc.list_scenarios(), "state": simulator.get_state(user["site_id"])}


@app.get("/api/scenarios/state")
def scenarios_state(user: dict = U):
    return simulator.get_state(user["site_id"])


@app.post("/api/scenarios/start")
def scenarios_start(body: dict = Body(...), user: dict = U):
    return run(simulator.start, user, str(body.get("scenario", "")), str(body.get("worker_id", "")), float(body.get("interval", 2.0)))


@app.post("/api/scenarios/pause")
def scenarios_pause(user: dict = U):
    return run(simulator.pause, user)


@app.post("/api/scenarios/resume")
def scenarios_resume(user: dict = U):
    return run(simulator.resume, user)


@app.post("/api/scenarios/step")
def scenarios_step(user: dict = U):
    services.require(user, "scenario.run")
    with core.db() as c:
        return simulator.step_once(c, user["site_id"])


@app.post("/api/scenarios/reset")
def scenarios_reset(user: dict = U):
    return run(simulator.reset, user)
