"""시나리오 재생과 시뮬레이션 데이터 공급기.

- 시나리오 재생: 결정론적 샘플을 수동 입력과 같은 분석 파이프라인(services.ingest)에 순서대로 투입한다.
- 시뮬레이션 공급기: 데이터 모드가 '시나리오 재생'일 때 정상 범위의 가상 샘플을 주기적으로 투입해
  대시보드가 최신 상태를 유지하게 한다. 실제 센서 데이터가 아니며 모든 값에 '시뮬레이션' 출처가 붙는다.
"""
from __future__ import annotations

import threading
import time
import uuid

from . import core, scenarios, services
from .core import jd, jl, now_iso, one, rows
from .defaults import PLACEMENTS, WORK_STATE_LABEL
from .scenarios import _base

RUNS: dict[str, dict] = {}
_runs_lock = threading.RLock()
_tick_counter = 0
FEED_INTERVAL = 10.0
_last_feed = 0.0
_last_escalate = 0.0
_last_prune = 0.0


def _public(run: dict | None) -> dict:
    if not run:
        return {"state": "idle", "source": "시뮬레이션 데이터"}
    keys = ("run_id", "scenario", "title", "worker_id", "worker_alias", "step", "total", "state", "interval", "label", "description", "expect", "started_at", "source", "log")
    return {k: run.get(k) for k in keys}


def get_state(site_id: str) -> dict:
    with _runs_lock:
        return _public(RUNS.get(site_id))


def start(c, user: dict, scenario_id: str, worker_id: str, interval: float = 2.0) -> dict:
    services.require(user, "scenario.run")
    if scenario_id not in scenarios.SCENARIOS:
        raise services.ApiError(404, "시나리오를 찾을 수 없습니다.", "not_found")
    if services.get_settings(c, user["site_id"])["data_mode"] != "scenario":
        raise services.ApiError(409, "현재 데이터 모드가 '수동 입력(시뮬레이션)'입니다. 설정에서 '시나리오 재생'으로 전환한 뒤 시작해 주세요.", "wrong_mode")
    w = one(c, "SELECT * FROM workers WHERE id=? AND site_id=?", (worker_id, user["site_id"]))
    if not w:
        raise services.ApiError(404, "작업자를 찾을 수 없습니다.", "not_found")
    with _runs_lock:
        cur = RUNS.get(user["site_id"])
        if cur and cur["state"] in ("running", "paused"):
            raise services.ApiError(409, "진행 중인 시나리오가 있습니다. 초기화한 뒤 다시 시작해 주세요.", "busy")
        steps = scenarios.build_steps(scenario_id)
        meta = scenarios.SCENARIOS[scenario_id]
        RUNS[user["site_id"]] = {
            "run_id": uuid.uuid4().hex[:10],
            "scenario": scenario_id,
            "title": meta["title"],
            "description": meta["description"],
            "expect": meta["expect"],
            "worker_id": worker_id,
            "worker_alias": w["alias"],
            "steps": steps,
            "step": 0,
            "total": len(steps),
            "state": "running",
            "interval": max(0.3, float(interval)),
            "next_at": time.time(),
            "label": "시작 대기",
            "started_at": now_iso(),
            "started_epoch": time.time(),
            "source": "시나리오 재생(시뮬레이션)",
            "site_id": user["site_id"],
            "log": [],
        }
    services.audit(c, user, "scenario.start", "scenario", scenario_id, {"worker": worker_id})
    return get_state(user["site_id"])


def pause(c, user: dict) -> dict:
    services.require(user, "scenario.run")
    with _runs_lock:
        r = RUNS.get(user["site_id"])
        if r and r["state"] == "running":
            r["state"] = "paused"
    return get_state(user["site_id"])


def resume(c, user: dict) -> dict:
    services.require(user, "scenario.run")
    with _runs_lock:
        r = RUNS.get(user["site_id"])
        if r and r["state"] == "paused":
            r["state"] = "running"
            r["next_at"] = time.time()
    return get_state(user["site_id"])


def _normal_sample(worker: dict, tick: int, idx: int) -> dict:
    return _base(worker["work_state"], tick + idx * 3, amp=0.22 + 0.04 * (idx % 8))


def reset(c, user: dict) -> dict:
    """진행을 멈추고 이전 시나리오 상태가 섞이지 않게 정리한다.

    이 시나리오 실행이 만든 '미접수' 경보만 삭제한다(접수·처리된 경보와 시드 기록은 유지).
    """
    services.require(user, "scenario.run")
    with _runs_lock:
        r = RUNS.pop(user["site_id"], None)
    removed = 0
    if r:
        since = core.iso(core.parse_iso(r["started_at"]))
        for a in rows(c, "SELECT id,detail FROM alerts WHERE site_id=? AND status='new' AND created_at>=? AND is_seed=0", (user["site_id"], since)):
            if (jl(a["detail"], {}) or {}).get("run_id") != r["run_id"]:
                continue
            for t in ("notifications", "interventions", "risk_events", "learning_records"):
                c.execute(f"DELETE FROM {t} WHERE alert_id=?", (a["id"],))
            c.execute("DELETE FROM alerts WHERE id=?", (a["id"],))
            removed += 1
        w = one(c, "SELECT * FROM workers WHERE id=?", (r["worker_id"],))
        if w:
            c.execute("UPDATE sensors SET status='connected' WHERE worker_id=?", (w["id"],))
            try:
                services.ingest(c, w["site_id"], w["id"], _normal_sample(w, 0, 0), w["work_state"], "simulation", series_id=f"simulation:{w['id']}")
            except services.ApiError:
                pass
        services.audit(c, user, "scenario.reset", "scenario", r["scenario"], {"removed_unacknowledged_alerts": removed})
    core.hub.publish(user["site_id"], "scenario", {"event": "reset"})
    return {**get_state(user["site_id"]), "removed_alerts": removed}


def step_once(c, site_id: str) -> dict:
    with _runs_lock:
        r = RUNS.get(site_id)
        if not r or r["state"] not in ("running", "paused") or r["step"] >= r["total"]:
            return _public(r)
        step = r["steps"][r["step"]]
        r["step"] += 1
        r["label"] = step.get("label", "")
        run_id, worker_id = r["run_id"], r["worker_id"]
        is_last = r["step"] >= r["total"]
    series = f"scenario:{run_id}"
    result = None
    try:
        if step.get("readings") is not None:
            result = services.ingest(
                c, site_id, worker_id, step["readings"], step["state"], "scenario",
                series_id=series, disconnected=step.get("disconnected", []), run_id=run_id,
            )
        if step.get("sos"):
            w = one(c, "SELECT * FROM workers WHERE id=?", (worker_id,))
            services.sos_event(c, w, source="scenario", run_id=run_id)
    except services.ApiError as e:
        with _runs_lock:
            r["log"].append({"step": r["step"], "error": e.message})
    with _runs_lock:
        r["log"].append(
            {
                "step": r["step"],
                "label": step.get("label", ""),
                "status": (result or {}).get("assessment", {}).get("status") if result else None,
                "score": (result or {}).get("assessment", {}).get("score") if result else None,
            }
        )
        r["log"] = r["log"][-30:]
        if is_last:
            r["state"] = "finished"
        r["next_at"] = time.time() + r["interval"]
    core.hub.publish(site_id, "scenario", {"event": "step", "step": r["step"], "total": r["total"], "worker_id": worker_id})
    return get_state(site_id)


# ------------------------------------------------------------------ 백그라운드 루프


def _feed(c) -> None:
    global _tick_counter
    _tick_counter += 1
    for site in rows(c, "SELECT id FROM sites"):
        s = services.get_settings(c, site["id"])
        if s["data_mode"] != "scenario":
            continue
        with _runs_lock:
            active = RUNS.get(site["id"])
            busy_worker = active["worker_id"] if active else None
        ws = rows(c, "SELECT * FROM workers WHERE site_id=? ORDER BY id", (site["id"],))
        ts = now_iso()
        for idx, w in enumerate(ws):
            if w["id"] == busy_worker:
                continue
            if w["sim_profile"] == "normal":
                try:
                    services.ingest(c, site["id"], w["id"], _normal_sample(w, _tick_counter, idx), w["work_state"], "simulation")
                except services.ApiError:
                    pass
            elif w["sim_profile"] == "pinned":
                # 고정 상태(시연용 경보 유지) 작업자는 재분석 없이 수신 시각만 갱신한다.
                c.execute("UPDATE workers SET last_seen=? WHERE id=?", (ts, w["id"]))
                c.execute("UPDATE sensors SET last_seen=? WHERE worker_id=? AND status='connected'", (ts, w["id"]))


def _prune(c) -> None:
    cutoff = core.iso(core.now() - __import__("datetime").timedelta(hours=30))
    c.execute("DELETE FROM sensor_samples WHERE source='simulation' AND ts<?", (cutoff,))
    c.execute("DELETE FROM risk_assessments WHERE source='simulation' AND ts<?", (cutoff,))


def tick() -> None:
    global _last_feed, _last_escalate, _last_prune
    t = time.time()
    due = []
    with _runs_lock:
        for site_id, r in RUNS.items():
            if r["state"] == "running" and t >= r["next_at"]:
                due.append(site_id)
    for site_id in due:
        with core.db() as c:
            step_once(c, site_id)
    if t - _last_feed >= FEED_INTERVAL:
        _last_feed = t
        with core.db() as c:
            _feed(c)
    if t - _last_escalate >= 5:
        _last_escalate = t
        with core.db() as c:
            services.escalate_unacknowledged(c)
    if t - _last_prune >= 600:
        _last_prune = t
        with core.db() as c:
            _prune(c)


_thread: threading.Thread | None = None
_stop = threading.Event()


def start_background() -> None:
    global _thread
    if _thread and _thread.is_alive():
        return
    _stop.clear()

    def loop():
        while not _stop.is_set():
            try:
                tick()
            except Exception as e:  # noqa: BLE001 - 시뮬레이터 오류가 서버를 멈추지 않도록
                print("[simulator] error:", e)
            _stop.wait(0.5)

    _thread = threading.Thread(target=loop, name="simulator", daemon=True)
    _thread.start()


def stop_background() -> None:
    _stop.set()
