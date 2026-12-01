"""업무 로직: 인증·권한, 입력 분석 파이프라인, 경보 생성/처리, 작업자 조회.

모든 함수는 열린 DB 연결 c와 인증된 사용자(user dict)를 받는다.
모든 조회·수정은 user["site_id"]로 범위를 제한한다(현장 데이터 격리).
"""
from __future__ import annotations

import copy
import uuid
from datetime import timedelta

from . import core, engine
from .core import jd, jl, now, now_iso, one, parse_iso, rows
from .defaults import (
    AXES,
    DEFAULT_SETTINGS,
    PLACEMENT_LABEL,
    PLACEMENTS,
    UNITS,
    WORK_STATE_LABEL,
    WORK_STATES,
)

# ------------------------------------------------------------------ 오류/권한


class ApiError(Exception):
    def __init__(self, status: int, message: str, code: str = "error", fields: dict | None = None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.code = code
        self.fields = fields or {}


ROLE_LABEL = {"site_manager": "현장소장", "safety_manager": "안전관리자", "worker": "작업자", "admin": "시스템 관리자"}
PERMS = {
    "site_manager": {"dashboard", "workers", "prevention", "alerts.read", "learning.read", "analytics", "settings.read", "profiles.read"},
    "safety_manager": {
        "dashboard", "workers", "prevention", "alerts.read", "alerts.handle", "manual.write", "manual.delete", "profiles.read",
        "profiles.write", "learning.read", "learning.review", "analytics", "settings.read", "settings.alerts", "scenario.run",
        "worker.proxy", "audit.read",
    },
    "worker": {"self"},
    "admin": {
        "dashboard", "workers", "prevention", "alerts.read", "manual.write", "manual.delete", "profiles.read", "profiles.write",
        "learning.read", "analytics", "settings.read", "settings.write", "settings.alerts", "scenario.run", "audit.read",
    },
}

STATUS_KO = {"new": "미접수", "acknowledged": "확인 접수", "inspecting": "현장 확인 중", "acting": "조치 중", "done": "완료"}
SEVERITY_KO = {
    "caution": "주의",
    "warning": "사전 경고",
    "priority": "우선 확인",
    "emergency": "긴급 의심",
    "disconnected": "연결 끊김",
}
SEVERITY_RANK = {"disconnected": 0, "caution": 1, "warning": 2, "priority": 3, "emergency": 4}
INSPECTION_LABELS = ["정상 작업", "위험행동", "아차사고", "사고", "센서 오류", "판단 불가"]
LEARNING_LABELS = ["정상", "관측된 위험징후", "아차사고", "사고", "센서 오류", "불확실"]
LABEL_MAP = {
    "정상 작업": "정상",
    "위험행동": "관측된 위험징후",
    "아차사고": "아차사고",
    "사고": "사고",
    "센서 오류": "센서 오류",
    "판단 불가": "불확실",
}
SOURCE_KO = {
    "manual": "수동 입력(시뮬레이션)",
    "scenario": "시나리오 재생(시뮬레이션)",
    "simulation": "시뮬레이션 데이터",
    "hardware": "실제 센서",
}


def has(user: dict, perm: str) -> bool:
    return perm in PERMS.get(user["role"], set())


def require(user: dict, perm: str) -> None:
    if not has(user, perm):
        raise ApiError(403, "이 작업을 수행할 권한이 없습니다.", "forbidden")


def audit(c, user: dict | None, action: str, entity: str = "", entity_id: str = "", detail=None, site_id: str | None = None):
    c.execute(
        "INSERT INTO audit_logs(site_id,actor_id,actor_name,action,entity,entity_id,ts,detail) VALUES(?,?,?,?,?,?,?,?)",
        (
            (user or {}).get("site_id", site_id),
            (user or {}).get("id"),
            (user or {}).get("display_name", "시스템"),
            action,
            entity,
            str(entity_id),
            now_iso(),
            jd(detail) if detail is not None else None,
        ),
    )


# ------------------------------------------------------------------ 인증


def authenticate(c, username: str, password: str) -> dict:
    u = one(c, "SELECT * FROM users WHERE username=?", (username.strip(),))
    if not u or not core.verify_password(password, u["password_hash"]):
        raise ApiError(401, "아이디 또는 비밀번호가 올바르지 않습니다.", "bad_credentials")
    audit(c, _public_user(u), "login", "user", u["id"])
    return {"token": core.make_token(u["id"]), "user": me(c, _public_user(u))}


def _public_user(u: dict) -> dict:
    return {k: u[k] for k in ("id", "site_id", "username", "display_name", "role", "worker_id")}


def user_from_token(c, token: str | None) -> dict:
    if not token:
        raise ApiError(401, "로그인이 필요합니다.", "unauthorized")
    uid = core.read_token(token)
    if not uid:
        raise ApiError(401, "로그인이 만료되었습니다. 다시 로그인해 주세요.", "unauthorized")
    u = one(c, "SELECT * FROM users WHERE id=?", (uid,))
    if not u:
        raise ApiError(401, "사용자를 찾을 수 없습니다.", "unauthorized")
    return _public_user(u)


def me(c, user: dict) -> dict:
    site = one(c, "SELECT * FROM sites WHERE id=?", (user["site_id"],))
    s = get_settings(c, user["site_id"])
    return {
        **user,
        "role_label": ROLE_LABEL[user["role"]],
        "site": site,
        "permissions": sorted(PERMS[user["role"]]),
        "data_mode": s["data_mode"],
    }


# ------------------------------------------------------------------ 설정


def get_settings(c, site_id: str) -> dict:
    out = copy.deepcopy(DEFAULT_SETTINGS)
    for r in rows(c, "SELECT key,value FROM settings WHERE site_id=?", (site_id,)):
        v = jl(r["value"])
        if r["key"] == "thresholds" and isinstance(v, dict):
            out["thresholds"].update(v)
        elif r["key"] == "recipients" and isinstance(v, dict):
            out["recipients"].update(v)
        else:
            out[r["key"]] = v
    return out


def set_setting(c, site_id: str, key: str, value) -> None:
    c.execute("INSERT OR REPLACE INTO settings(site_id,key,value) VALUES(?,?,?)", (site_id, key, jd(value)))


# ------------------------------------------------------------------ 기준 프로필


def load_profiles(c, site_id: str, trade: str, state: str) -> dict:
    out: dict[str, dict | None] = {pl: None for pl in PLACEMENTS}
    for r in rows(
        c,
        "SELECT * FROM sensor_threshold_profiles WHERE site_id=? AND trade=? AND work_state=? AND active=1",
        (site_id, trade, state),
    ):
        out.setdefault(r["placement"], None)
        if out.get(r["placement"]) is None:
            out[r["placement"]] = {}
        out[r["placement"]][r["axis"]] = {
            "min": r["min_value"],
            "max": r["max_value"],
            "version": r["version"],
            "unit": r["unit"],
            "id": r["id"],
        }
    return out


# ------------------------------------------------------------------ 작업자 조회


def _worker_or_404(c, user: dict, worker_id: str) -> dict:
    w = one(c, "SELECT * FROM workers WHERE id=? AND site_id=?", (worker_id, user["site_id"]))
    if not w:
        raise ApiError(404, "작업자를 찾을 수 없습니다.", "not_found")
    if user["role"] == "worker" and user.get("worker_id") != worker_id:
        raise ApiError(403, "본인 정보만 조회할 수 있습니다.", "forbidden")
    return w


def _effective(w: dict, sensors: list[dict], open_alerts: list[dict], stale_sec: int, now_dt) -> tuple[str, str | None, bool]:
    status = w["status"]
    note = None
    stale = False
    ls = w.get("last_seen")
    if not ls:
        status, note, stale = "unknown", "수신 이력이 없어 상태를 판정할 수 없습니다.", True
    else:
        age = (now_dt - parse_iso(ls)).total_seconds()
        if age > stale_sec:
            stale = True
            if status != "disconnected":
                status = "unknown"
            note = f"최신 데이터가 아닙니다. 마지막 수신 {int(age // 60)}분 전입니다."
    if status in ("normal", "unknown") and any(s["status"] == "disconnected" for s in sensors):
        status = "disconnected"
        note = "센서 연결이 끊겨 정상으로 표시하지 않습니다."
    for a in open_alerts:
        if a["kind"] in ("risk", "emergency", "sos") and a["severity"] in ("warning", "priority", "emergency"):
            if engine.STATUS_RANK[a["severity"]] > engine.STATUS_RANK[status]:
                status = a["severity"]
                note = "관리자 확인·조치가 완료될 때까지 경보 상태를 유지합니다(점수 하락만으로 해제하지 않음)."
    return status, note, stale


def _site_context(c, site_id: str) -> dict:
    s = get_settings(c, site_id)
    zones = {z["id"]: z for z in rows(c, "SELECT * FROM zones WHERE site_id=?", (site_id,))}
    sens: dict[str, list] = {}
    for r in rows(c, "SELECT * FROM sensors WHERE site_id=? ORDER BY id", (site_id,)):
        sens.setdefault(r["worker_id"], []).append(r)
    alerts: dict[str, list] = {}
    for r in rows(c, "SELECT id,worker_id,severity,kind,status FROM alerts WHERE site_id=? AND status!='done'", (site_id,)):
        alerts.setdefault(r["worker_id"], []).append(r)
    locs: dict[str, dict] = {}
    for r in rows(c, "SELECT * FROM locations WHERE site_id=? ORDER BY ts", (site_id,)):
        locs[r["worker_id"]] = r
    users = {u["id"]: u for u in rows(c, "SELECT id,display_name,role FROM users WHERE site_id=?", (site_id,))}
    return {"settings": s, "zones": zones, "sensors": sens, "alerts": alerts, "locs": locs, "users": users}


def _worker_view(w: dict, ctx: dict, now_dt) -> dict:
    sensors = ctx["sensors"].get(w["id"], [])
    open_alerts = ctx["alerts"].get(w["id"], [])
    status, note, stale = _effective(w, sensors, open_alerts, ctx["settings"]["stale_after_sec"], now_dt)
    zone = ctx["zones"].get(w["zone_id"])
    loc = ctx["locs"].get(w["id"])
    states = jl(w.get("sensor_states"), {}) or {}
    return {
        "id": w["id"],
        "alias": w["alias"],
        "trade": w["trade"],
        "zone_id": w["zone_id"],
        "zone_name": zone["name"] if zone else "미지정",
        "work_state": w["work_state"],
        "work_state_label": WORK_STATE_LABEL.get(w["work_state"], w["work_state"]),
        "status": status,
        "status_label": engine.STATUS_LABEL[status],
        "status_note": note,
        "stale": stale,
        "score": w["score"] if status not in ("unknown", "disconnected") or w["score"] is not None else None,
        "reasons": jl(w["reasons"], []),
        "quality": w["quality"],
        "data_source": w["data_source"],
        "data_source_label": SOURCE_KO.get(w["data_source"], w["data_source"]),
        "last_seen": w["last_seen"],
        "last_assessment_at": w["last_assessment_at"],
        "open_alerts": len(open_alerts),
        "assignee": ctx["users"].get(w["assignee_id"], {}).get("display_name") if w.get("assignee_id") else None,
        "sensors": [
            {
                "id": s["id"],
                "placement": s["placement"],
                "label": PLACEMENT_LABEL[s["placement"]],
                "connection": s["status"],
                "status": ("disconnected" if s["status"] == "disconnected" else states.get(s["placement"], "unknown")),
                "battery": s["battery"],
                "last_seen": s["last_seen"],
                "source": s["source"],
                "source_label": SOURCE_KO.get(s["source"], s["source"]),
            }
            for s in sorted(sensors, key=lambda x: PLACEMENTS.index(x["placement"]))
        ],
        "location": (
            {
                "zone_name": ctx["zones"].get(loc["zone_id"], {}).get("name", "미확인"),
                "zone_id": loc["zone_id"],
                "source": loc["source"],
                "ts": loc["ts"],
            }
            if loc
            else None
        ),
    }


def list_workers(c, user: dict, trade=None, zone=None, status=None, work_state=None, q=None, sensor=None) -> list[dict]:
    if user["role"] == "worker":
        w = one(c, "SELECT * FROM workers WHERE id=? AND site_id=?", (user.get("worker_id"), user["site_id"]))
        ws = [w] if w else []
    else:
        require(user, "workers")
        ws = rows(c, "SELECT * FROM workers WHERE site_id=? ORDER BY id", (user["site_id"],))
    ctx = _site_context(c, user["site_id"])
    n = now()
    views = [_worker_view(w, ctx, n) for w in ws]
    out = []
    for v in views:
        if trade and v["trade"] != trade:
            continue
        if zone and v["zone_id"] != zone:
            continue
        if work_state and v["work_state"] != work_state:
            continue
        if status:
            if status == "attention":
                if v["status"] not in ("unknown", "disconnected"):
                    continue
            elif status == "warning":
                if v["status"] not in ("warning", "priority"):
                    continue
            elif v["status"] != status:
                continue
        if sensor == "disconnected" and not any(s["connection"] == "disconnected" for s in v["sensors"]):
            continue
        if q and q.strip().lower() not in (v["id"] + " " + v["alias"]).lower():
            continue
        out.append(v)
    out.sort(key=lambda v: (-engine.STATUS_RANK[v["status"]], -(v["score"] or 0), v["id"]))
    return out


def get_worker(c, user: dict, worker_id: str) -> dict:
    w = _worker_or_404(c, user, worker_id)
    ctx = _site_context(c, user["site_id"])
    v = _worker_view(w, ctx, now())
    prof = load_profiles(c, user["site_id"], w["trade"], w["work_state"])
    v["profile_status"] = {
        pl: (
            {"configured": True, "version": max(p["version"] for p in prof[pl].values())}
            if prof.get(pl) and len(prof[pl]) == 6
            else {"configured": False, "version": None}
        )
        for pl in PLACEMENTS
    }
    last = one(
        c,
        "SELECT * FROM risk_assessments WHERE worker_id=? AND site_id=? ORDER BY ts DESC, id DESC LIMIT 1",
        (worker_id, user["site_id"]),
    )
    v["latest_assessment"] = _assessment_view(last) if last else None
    v["model"] = {"mode": "rule_based", "label": "규칙 기반 모드", "status": "데이터 부족", "note": "학습 모델이 활성화되지 않았습니다. 입력값과 정상 기준의 비교 규칙으로 동작합니다."}
    v["recent_alerts"] = [
        _alert_row(a, ctx, w)
        for a in rows(c, "SELECT * FROM alerts WHERE worker_id=? AND site_id=? ORDER BY created_at DESC LIMIT 8", (worker_id, user["site_id"]))
    ]
    return v


def _assessment_view(r: dict) -> dict:
    d = jl(r["detail"], {})
    return {
        "id": r["id"],
        "ts": r["ts"],
        "score": r["score"],
        "status": r["status"],
        "status_label": engine.STATUS_LABEL.get(r["status"], r["status"]),
        "reasons": jl(r["reasons"], []),
        "features": jl(r["features"], []),
        "quality": r["quality"],
        "source": r["source"],
        "source_label": SOURCE_KO.get(r["source"], r["source"]),
        "work_state": r["work_state"],
        "work_state_label": WORK_STATE_LABEL.get(r["work_state"], r["work_state"]),
        "model_version": r["model_version"],
        "batch_id": r["batch_id"],
        "sensors": d.get("sensors", {}),
        "persistence": d.get("persistence"),
        "emergency": d.get("emergency"),
        "excluded_features": d.get("excluded_features", []),
        "analyzed_sensors": d.get("analyzed_sensors"),
        "deviation_count": d.get("deviation_count"),
        "level": d.get("level"),
    }


# ------------------------------------------------------------------ 입력 분석 파이프라인


def _load_history(c, worker_id: str, series_id: str, cfg: dict) -> list[dict]:
    since = core.iso(now() - timedelta(seconds=int(cfg["series_window_sec"])))
    r = rows(
        c,
        "SELECT ts,work_state,score,sensor_out,peaks FROM risk_assessments WHERE worker_id=? AND series_id=? AND ts>=? "
        "ORDER BY ts DESC, id DESC LIMIT 20",
        (worker_id, series_id, since),
    )
    r.reverse()
    return [
        {"ts": x["ts"], "work_state": x["work_state"], "score": x["score"], "sensor_out": jl(x["sensor_out"], []), "peaks": jl(x["peaks"], {})}
        for x in r
    ]


def _slim_sensors(res: dict) -> dict:
    out = {}
    for pl, s in res["sensors"].items():
        out[pl] = {
            "placement": pl,
            "label": s["label"],
            "status": s["status"],
            "state": s["state"],
            "values": s["values"],
            "deviations": s["deviations"],
            "profile_version": s["profile_version"],
            "persist_count": s.get("persist_count", 0),
            "acc_mag": s["acc_mag"],
            "gyro_mag": s["gyro_mag"],
            "feature": s["feature"],
        }
    return out


def ingest(
    c,
    site_id: str,
    worker_id: str,
    readings_raw: dict,
    work_state: str,
    source: str,
    actor: dict | None = None,
    series_id: str | None = None,
    disconnected: list[str] | tuple = (),
    batch_id: str | None = None,
    measured_at: str | None = None,
    run_id: str | None = None,
) -> dict:
    """3센서 6축 입력을 검증·분석·저장하고 필요한 경보를 생성한다."""
    w = one(c, "SELECT * FROM workers WHERE id=? AND site_id=?", (worker_id, site_id))
    if not w:
        raise ApiError(404, "작업자를 찾을 수 없습니다.", "not_found")
    if work_state not in WORK_STATES:
        raise ApiError(422, "작업 상태를 선택해 주세요.", "validation", {"work_state": "보행/계단 이동/반복 작업/휴식 중에서 선택해 주세요."})
    settings = get_settings(c, site_id)
    cfg = engine.cfg_of(settings["thresholds"])

    # 중복 요청 방지
    if batch_id:
        dup = one(c, "SELECT * FROM risk_assessments WHERE site_id=? AND worker_id=? AND batch_id=?", (site_id, worker_id, batch_id))
        if dup:
            return {"duplicate": True, "assessment": _assessment_view(dup), "alerts": [], "batch_id": batch_id}
    batch_id = batch_id or uuid.uuid4().hex[:12]

    if measured_at:
        try:
            age = (now() - parse_iso(measured_at)).total_seconds()
        except ValueError:
            raise ApiError(422, "입력 시각 형식이 올바르지 않습니다.", "validation", {"measured_at": "ISO 8601 형식이어야 합니다."})
        if age > settings["stale_after_sec"]:
            raise ApiError(422, "오래된 데이터입니다. 최신 데이터가 아니므로 분석하지 않았습니다.", "stale", {"measured_at": "최신 데이터가 아닙니다."})

    clean, errors = engine.validate_readings(readings_raw)
    for pl in disconnected:
        clean[pl] = None
        errors = {k: v for k, v in errors.items() if not k.startswith(pl)}
    if errors:
        raise ApiError(422, "입력값을 확인해 주세요. 오류가 있어 분석을 완료하지 않았습니다.", "validation", errors)
    if all(v is None for v in clean.values()) and not disconnected:
        raise ApiError(422, "입력된 센서 값이 없습니다. 센서 1개 이상의 값을 입력해 주세요.", "validation", {"_all": "입력된 센서 값이 없습니다."})

    ts = now_iso()
    series_id = series_id or f"{source}:{worker_id}"
    profiles = load_profiles(c, site_id, w["trade"], work_state)
    history = _load_history(c, worker_id, series_id, cfg)
    res = engine.evaluate(clean, profiles, work_state, history, cfg, disconnected=list(disconnected), ts=ts)

    # --- 저장: 센서 샘플
    sensors = {s["placement"]: s for s in rows(c, "SELECT * FROM sensors WHERE worker_id=?", (worker_id,))}
    for pl in PLACEMENTS:
        sn = sensors.get(pl)
        vals = clean.get(pl)
        if pl in disconnected and sn:
            c.execute("UPDATE sensors SET status='disconnected' WHERE id=?", (sn["id"],))
            continue
        if vals is None or not sn:
            continue
        seq = (one(c, "SELECT COALESCE(MAX(sequence),0)+1 AS n FROM sensor_samples WHERE sensor_id=?", (sn["id"],)) or {"n": 1})["n"]
        c.execute(
            "INSERT INTO sensor_samples(site_id,sensor_id,worker_id,ts,sequence,ax,ay,az,gx,gy,gz,quality,source,placement,batch_id) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (site_id, sn["id"], worker_id, ts, seq, *(vals[a] for a in AXES), "ok", source, pl, batch_id),
        )
        c.execute("UPDATE sensors SET last_seen=?, status='connected', source=? WHERE id=?", (ts, source if source != "manual" else "manual", sn["id"]))
        if source == "manual":
            c.execute(
                "INSERT INTO manual_sensor_entries(site_id,batch_id,worker_id,sensor_id,placement,source_mode,ts,work_state,ax,ay,az,gx,gy,gz,"
                "input_quality,entered_by,profile_version,status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    site_id, batch_id, worker_id, sn["id"], pl, "manual_simulation", ts, work_state, *(vals[a] for a in AXES),
                    "ok" if res["sensors"][pl]["state"] == "ok" else res["sensors"][pl]["state"],
                    (actor or {}).get("id"), res["sensors"][pl]["profile_version"], res["sensors"][pl]["status"],
                ),
            )

    detail = {
        "sensors": _slim_sensors(res),
        "persistence": res["persistence"],
        "emergency": res["emergency"],
        "excluded_features": res["excluded_features"],
        "analyzed_sensors": res["analyzed_sensors"],
        "deviation_count": res["deviation_count"],
        "level": res["level"],
        "mode": "rule_based",
        "run_id": run_id,
    }
    c.execute(
        "INSERT INTO risk_assessments(site_id,worker_id,ts,score,status,reasons,features,quality,model_version,source,series_id,work_state,"
        "sensor_out,peaks,detail,batch_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (
            site_id, worker_id, ts, res["score"], res["status"], jd(res["reasons"]), jd(res["features"]), res["quality"], "rule-based-v1",
            source, series_id, work_state, jd(res["sensor_out"]), jd(res["peaks"]), jd(detail), batch_id,
        ),
    )
    states = {pl: res["sensors"][pl]["status"] for pl in PLACEMENTS}
    c.execute(
        "UPDATE workers SET status=?, score=?, reasons=?, last_seen=?, last_assessment_at=?, quality=?, work_state=?, data_source=?, sensor_states=? WHERE id=?",
        (res["status"], res["score"], jd(res["reasons"][:6]), ts, ts, res["quality"], work_state, source, jd(states), worker_id),
    )

    # --- 경보
    w = one(c, "SELECT * FROM workers WHERE id=?", (worker_id,))
    alerts_out = []
    snap = {
        "sensors": {pl: {k: v for k, v in s.items() if k in ("label", "status", "values", "deviations", "profile_version")} for pl, s in detail["sensors"].items()},
        "persistence": res["persistence"],
        "work_state": work_state,
        "input_ts": ts,
        "run_id": run_id,
        "features": res["features"],
    }
    if res["emergency"]:
        a = raise_alert(
            c, w, "emergency", "emergency", res["score"], res["reasons"][:6], {**snap, "emergency": res["emergency"]}, source, ts,
            evidence_key=res["emergency"]["impact_ts"],
        )
        alerts_out.append(a)
    elif res["level"] >= 1:
        sev = LEVEL_SEV[res["level"]]
        a = raise_alert(c, w, "risk", sev, res["score"], res["reasons"][:6], snap, source, ts)
        alerts_out.append(a)
    if res["disconnected"]:
        a = raise_alert(
            c, w, "sensor_fault", "disconnected", None,
            [f"{PLACEMENT_LABEL[pl]} 센서 데이터가 수신되지 않습니다." for pl in res["disconnected"]],
            {**snap, "placements": list(res["disconnected"])}, source, ts,
        )
        alerts_out.append(a)

    core.hub.publish(site_id, "assessment", {"worker_id": worker_id, "status": res["status"], "score": res["score"]})
    return {
        "duplicate": False,
        "batch_id": batch_id,
        "assessment": {
            **_assessment_view(one(c, "SELECT * FROM risk_assessments WHERE site_id=? AND batch_id=? AND worker_id=? ORDER BY id DESC LIMIT 1", (site_id, batch_id, worker_id))),
            "summary": {
                "status": res["status"],
                "status_label": engine.STATUS_LABEL[res["status"]],
                "analyzed_sensors": res["analyzed_sensors"],
                "deviation_count": res["deviation_count"],
                "score": res["score"],
            },
            "message": engine.MESSAGES_MANAGER.get(res["status"]),
        },
        "alerts": alerts_out,
    }


LEVEL_SEV = {1: "caution", 2: "warning", 3: "priority", 4: "emergency"}


# ------------------------------------------------------------------ 경보 생성


def _next_alert_id(c) -> str:
    r = one(c, "SELECT MAX(CAST(SUBSTR(id,4) AS INTEGER)) AS n FROM alerts")
    return f"AL-{((r or {}).get('n') or 0) + 1:04d}"


def _timeline(c, site_id: str, alert_id: str, action: str, note: str = "", actor: dict | None = None, outcome: str | None = None, ts: str | None = None):
    c.execute(
        "INSERT INTO interventions(site_id,alert_id,actor_id,actor_name,action,note,ts,outcome) VALUES(?,?,?,?,?,?,?,?)",
        (site_id, alert_id, (actor or {}).get("id"), (actor or {}).get("display_name", "시스템"), action, note, ts or now_iso(), outcome),
    )


def _notify(c, alert: dict, worker: dict, key: str, event: str) -> None:
    site_id = alert["site_id"]
    mgr_msg = engine.MESSAGES_MANAGER.get(key, engine.MESSAGES_MANAGER["unknown"])
    wk_msg = engine.MESSAGES_WORKER.get(key)
    ts = now_iso()
    targets = [("manager", f"[{worker['alias']}] {mgr_msg}", core.hub.has_listener(site_id, role="safety_manager"))]
    if wk_msg:
        targets.append(("worker", wk_msg, core.hub.has_listener(site_id, role="worker", worker_id=worker["id"])))
    for audience, msg, delivered in targets:
        c.execute(
            "INSERT INTO notifications(site_id,alert_id,worker_id,audience,channel,severity,message,created_at,delivered,kind) VALUES(?,?,?,?,?,?,?,?,?,?)",
            (site_id, alert["id"], worker["id"], audience, "web", alert["severity"], msg, ts, 1 if delivered else 0, event),
        )
    core.hub.publish(
        site_id,
        "alert",
        {"event": event, "alert_id": alert["id"], "worker_id": worker["id"], "severity": alert["severity"], "kind": alert["kind"], "title": alert["title"]},
    )


def raise_alert(c, worker: dict, kind: str, severity: str, score, reasons: list, detail: dict, source: str, data_ts: str, evidence_key: str | None = None) -> dict:
    site_id = worker["site_id"]
    ts = now_iso()
    open_same = rows(c, "SELECT * FROM alerts WHERE worker_id=? AND status!='done' ORDER BY created_at DESC", (worker["id"],))
    notif_key = "sos" if kind == "sos" else ("disconnected" if kind == "sensor_fault" else severity)

    def title_of(sev):
        return f"{worker['alias']} · {SEVERITY_KO[sev] if kind != 'sos' else 'SOS 긴급 요청'}"

    if kind in ("risk", "emergency", "sensor_fault"):
        existing = None
        if kind == "risk":
            existing = next((a for a in open_same if a["kind"] == "risk"), None)
        elif kind == "emergency":
            existing = next((a for a in open_same if a["kind"] == "emergency" and a["evidence_key"] == evidence_key), None)
            if not existing:
                # 아직 아무도 접수하지 않은 위험징후 경보는 같은 사건으로 보고 긴급으로 승격(중복 묶기)
                existing = next((a for a in open_same if a["kind"] == "risk" and a["status"] == "new"), None)
        else:
            existing = next((a for a in open_same if a["kind"] == "sensor_fault"), None)
        if existing:
            up = SEVERITY_RANK[severity] > SEVERITY_RANK[existing["severity"]] or (kind == "emergency" and existing["kind"] == "risk")
            if up:
                c.execute(
                    "UPDATE alerts SET severity=?, kind=?, score=?, reasons=?, detail=?, updated_at=?, last_data_at=?, count=count+1, title=?, message=?, evidence_key=? WHERE id=?",
                    (severity, kind, score, jd(reasons), jd(detail), ts, data_ts, title_of(severity),
                     engine.MESSAGES_MANAGER.get(notif_key, ""), evidence_key or existing["evidence_key"], existing["id"]),
                )
                _timeline(c, site_id, existing["id"], "escalated", f"심각도 변경: {SEVERITY_KO[existing['severity']]} → {SEVERITY_KO[severity]}")
                a = one(c, "SELECT * FROM alerts WHERE id=?", (existing["id"],))
                _notify(c, a, worker, notif_key, "escalated")
                return _alert_brief(a, worker, "escalated")
            c.execute(
                "UPDATE alerts SET updated_at=?, last_data_at=?, count=count+1, score=COALESCE(?,score) WHERE id=?",
                (ts, data_ts, score, existing["id"]),
            )
            a = one(c, "SELECT * FROM alerts WHERE id=?", (existing["id"],))
            return _alert_brief(a, worker, "merged")

    aid = _next_alert_id(c)
    c.execute(
        "INSERT INTO alerts(id,site_id,worker_id,severity,kind,score,reasons,detail,status,created_at,updated_at,last_data_at,source,title,message,evidence_key) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (aid, site_id, worker["id"], severity, kind, score, jd(reasons), jd(detail), "new", ts, ts, data_ts, source, title_of(severity),
         engine.MESSAGES_MANAGER.get(notif_key, ""), evidence_key),
    )
    _timeline(c, site_id, aid, "created", "경보가 생성되었습니다. 담당자 접수를 기다립니다.")
    a = one(c, "SELECT * FROM alerts WHERE id=?", (aid,))
    c.execute(
        "INSERT INTO risk_events(site_id,worker_id,type,onset_at,alert_at,evidence_ref,review_status,alert_id) VALUES(?,?,?,?,?,?,'pending',?)",
        (site_id, worker["id"], kind, data_ts, ts, f"alert:{aid}", aid),
    )
    _notify(c, a, worker, notif_key, "created")
    return _alert_brief(a, worker, "created")


def create_sos(c, user: dict, worker_id: str) -> dict:
    """화면 SOS 버튼. 위험 점수와 무관한 별도 긴급 경로."""
    w = one(c, "SELECT * FROM workers WHERE id=? AND site_id=?", (worker_id, user["site_id"]))
    if not w:
        raise ApiError(404, "작업자를 찾을 수 없습니다.", "not_found")
    if user["role"] == "worker":
        if user.get("worker_id") != worker_id:
            raise ApiError(403, "본인 SOS만 요청할 수 있습니다.", "forbidden")
    else:
        require(user, "worker.proxy")
    return sos_event(c, w, source="manual", actor=user)


def sos_event(c, w: dict, source: str = "manual", actor: dict | None = None, run_id: str | None = None) -> dict:
    ts = now_iso()
    reasons = ["작업자가 화면 SOS 버튼으로 긴급 확인을 요청했습니다(위험 점수와 무관한 별도 긴급 경로)."]
    detail = {"sos": True, "requested_by": (actor or {}).get("display_name", "시스템"), "run_id": run_id, "input_ts": ts}
    c.execute(
        "UPDATE workers SET status='emergency', reasons=?, last_seen=?, last_assessment_at=? WHERE id=?",
        (jd(reasons), ts, ts, w["id"]),
    )
    a = raise_alert(c, w, "sos", "emergency", None, reasons, detail, source, ts)
    audit(c, actor, "sos", "worker", w["id"], {"alert": a["id"]}, site_id=w["site_id"])
    core.hub.publish(w["site_id"], "assessment", {"worker_id": w["id"], "status": "emergency", "score": None})
    return {"alert": a, "message": "SOS가 서버에 접수되었습니다. 담당자 접수 여부는 경보 상태에서 확인하세요."}


def _alert_brief(a: dict, worker: dict, event: str) -> dict:
    return {
        "id": a["id"],
        "event": event,
        "severity": a["severity"],
        "severity_label": SEVERITY_KO[a["severity"]],
        "kind": a["kind"],
        "status": a["status"],
        "title": a["title"],
        "worker_id": worker["id"],
        "count": a["count"],
    }


# ------------------------------------------------------------------ 경보 조회


def _alert_row(a: dict, ctx: dict, w: dict | None = None) -> dict:
    zone = ctx["zones"].get(w["zone_id"]) if w else None
    loc = ctx["locs"].get(a["worker_id"])
    det = jl(a["detail"], {})
    return {
        "id": a["id"],
        "worker_id": a["worker_id"],
        "worker_alias": w["alias"] if w else a["worker_id"],
        "trade": w["trade"] if w else None,
        "zone_name": zone["name"] if zone else "미지정",
        "zone_id": w["zone_id"] if w else None,
        "location_text": (
            f"{ctx['zones'].get(loc['zone_id'], {}).get('name', '미확인')} (마지막 확인 {loc['ts']})" if loc else "위치 미확인"
        ),
        "severity": a["severity"],
        "severity_label": SEVERITY_KO[a["severity"]] if a["kind"] != "sos" else "SOS 긴급 요청",
        "kind": a["kind"],
        "title": a["title"],
        "message": a["message"],
        "score": a["score"],
        "reasons": jl(a["reasons"], []),
        "status": a["status"],
        "status_label": STATUS_KO[a["status"]],
        "assignee_id": a["assignee_id"],
        "assignee": ctx["users"].get(a["assignee_id"], {}).get("display_name") if a["assignee_id"] else None,
        "created_at": a["created_at"],
        "updated_at": a["updated_at"],
        "last_data_at": a["last_data_at"],
        "completed_at": a["completed_at"],
        "count": a["count"],
        "source": a["source"],
        "source_label": SOURCE_KO.get(a["source"], a["source"]),
        "is_seed": bool(a["is_seed"]),
        "model_version": a["model_version"],
        "run_id": det.get("run_id"),
    }


def list_alerts(c, user: dict, status=None, severity=None, trade=None, zone=None, assignee=None, date_from=None, date_to=None, worker_id=None, limit=200) -> list[dict]:
    require(user, "alerts.read")
    ctx = _site_context(c, user["site_id"])
    workers = {w["id"]: w for w in rows(c, "SELECT * FROM workers WHERE site_id=?", (user["site_id"],))}
    sql = "SELECT * FROM alerts WHERE site_id=?"
    args: list = [user["site_id"]]
    if status == "open":
        sql += " AND status!='done'"
    elif status:
        sql += " AND status=?"
        args.append(status)
    if severity:
        sql += " AND severity=?"
        args.append(severity)
    if assignee:
        sql += " AND assignee_id=?"
        args.append(assignee)
    if worker_id:
        sql += " AND worker_id=?"
        args.append(worker_id)
    if date_from:
        sql += " AND created_at>=?"
        args.append(date_from)
    if date_to:
        sql += " AND created_at<=?"
        args.append(date_to)
    out = []
    for a in rows(c, sql, args):
        w = workers.get(a["worker_id"])
        if trade and (not w or w["trade"] != trade):
            continue
        if zone and (not w or w["zone_id"] != zone):
            continue
        out.append(_alert_row(a, ctx, w))
    out.sort(key=lambda r: (r["status"] == "done", -SEVERITY_RANK[r["severity"]], _neg(r["created_at"])))
    return out[:limit]


def _neg(s: str) -> float:
    return -parse_iso(s).timestamp()


def _alert_or_404(c, user: dict, alert_id: str) -> dict:
    a = one(c, "SELECT * FROM alerts WHERE id=? AND site_id=?", (alert_id, user["site_id"]))
    if not a:
        raise ApiError(404, "경보를 찾을 수 없습니다.", "not_found")
    return a


def get_alert(c, user: dict, alert_id: str) -> dict:
    if user["role"] == "worker":
        a = _alert_or_404(c, user, alert_id)
        if a["worker_id"] != user.get("worker_id"):
            raise ApiError(403, "본인 경보만 조회할 수 있습니다.", "forbidden")
    else:
        require(user, "alerts.read")
        a = _alert_or_404(c, user, alert_id)
    ctx = _site_context(c, user["site_id"])
    w = one(c, "SELECT * FROM workers WHERE id=?", (a["worker_id"],))
    out = _alert_row(a, ctx, w)
    out["detail"] = jl(a["detail"], {})
    out["timeline"] = rows(c, "SELECT * FROM interventions WHERE alert_id=? ORDER BY ts, id", (alert_id,))
    out["inspections"] = rows(c, "SELECT * FROM inspections WHERE alert_id=? ORDER BY checked_at, id", (alert_id,))
    out["notifications"] = rows(c, "SELECT id,audience,channel,message,created_at,delivered,acknowledged_at,kind FROM notifications WHERE alert_id=? ORDER BY created_at, id", (alert_id,))
    out["related"] = [
        _alert_row(r, ctx, w)
        for r in rows(c, "SELECT * FROM alerts WHERE worker_id=? AND id!=? ORDER BY created_at DESC LIMIT 5", (a["worker_id"], alert_id))
    ]
    out["allowed_labels"] = INSPECTION_LABELS
    out["worker_notice"] = "작업자 응답만으로 긴급 경보를 종료하지 않습니다. 현장 확인과 안전관리자 조치 기록이 필요합니다."
    return out


# ------------------------------------------------------------------ 경보 처리 워크플로


def _set_status(c, a: dict, status: str, actor: dict, action: str, note: str = "") -> None:
    ts = now_iso()
    done = ts if status == "done" else None
    c.execute("UPDATE alerts SET status=?, updated_at=?, completed_at=COALESCE(?,completed_at) WHERE id=?", (status, ts, done, a["id"]))
    _timeline(c, a["site_id"], a["id"], action, note, actor)
    core.hub.publish(a["site_id"], "alert", {"event": "status", "alert_id": a["id"], "worker_id": a["worker_id"], "status": status, "severity": a["severity"], "kind": a["kind"]})


def acknowledge(c, user: dict, alert_id: str) -> dict:
    require(user, "alerts.handle")
    a = _alert_or_404(c, user, alert_id)
    if a["status"] != "new":
        raise ApiError(409, "이미 접수된 경보입니다.", "invalid_state")
    c.execute("UPDATE alerts SET assignee_id=? WHERE id=?", (user["id"], alert_id))
    c.execute("UPDATE workers SET assignee_id=? WHERE id=?", (user["id"], a["worker_id"]))
    c.execute("UPDATE notifications SET acknowledged_at=? WHERE alert_id=? AND audience IN ('manager','backup') AND acknowledged_at IS NULL", (now_iso(), alert_id))
    _set_status(c, a, "acknowledged", user, "acknowledged", f"{user['display_name']} 안전관리자가 경보를 접수했습니다.")
    audit(c, user, "alert.acknowledge", "alert", alert_id)
    return get_alert(c, user, alert_id)


def assign(c, user: dict, alert_id: str, assignee_id: str) -> dict:
    require(user, "alerts.handle")
    a = _alert_or_404(c, user, alert_id)
    tgt = one(c, "SELECT * FROM users WHERE id=? AND site_id=? AND role='safety_manager'", (assignee_id, user["site_id"]))
    if not tgt:
        raise ApiError(422, "같은 현장의 안전관리자만 담당자로 지정할 수 있습니다.", "validation", {"assignee_id": "담당자를 다시 선택해 주세요."})
    c.execute("UPDATE alerts SET assignee_id=?, updated_at=? WHERE id=?", (assignee_id, now_iso(), alert_id))
    _timeline(c, a["site_id"], alert_id, "assigned", f"담당자를 {tgt['display_name']}(으)로 배정했습니다.", user)
    audit(c, user, "alert.assign", "alert", alert_id, {"assignee": assignee_id})
    core.hub.publish(a["site_id"], "alert", {"event": "assigned", "alert_id": alert_id, "worker_id": a["worker_id"]})
    return get_alert(c, user, alert_id)


def start_inspection(c, user: dict, alert_id: str) -> dict:
    require(user, "alerts.handle")
    a = _alert_or_404(c, user, alert_id)
    if a["status"] != "acknowledged":
        raise ApiError(409, "확인 접수된 경보만 현장 확인을 시작할 수 있습니다.", "invalid_state")
    _set_status(c, a, "inspecting", user, "inspecting", "현장 확인을 시작했습니다.")
    audit(c, user, "alert.inspecting", "alert", alert_id)
    return get_alert(c, user, alert_id)


def save_inspection(c, user: dict, alert_id: str, label: str, notes: str, action: str, photo_name: str | None = None) -> dict:
    require(user, "alerts.handle")
    a = _alert_or_404(c, user, alert_id)
    if a["status"] not in ("inspecting", "acting"):
        raise ApiError(409, "현장 확인 중인 경보에만 확인 결과를 저장할 수 있습니다. 먼저 '현장 확인 시작'을 눌러 주세요.", "invalid_state")
    fields = {}
    if label not in INSPECTION_LABELS:
        fields["label"] = "확인 결과를 선택해 주세요."
    if not (action or "").strip():
        fields["action"] = "조치 내용을 입력해 주세요."
    if fields:
        raise ApiError(422, "입력값을 확인해 주세요.", "validation", fields)
    ts = now_iso()
    c.execute(
        "INSERT INTO inspections(site_id,alert_id,reviewer_id,label,notes,action,checked_at,reviewed_at,photo_name) VALUES(?,?,?,?,?,?,?,?,?)",
        (a["site_id"], alert_id, user["id"], label, notes, action, ts, ts, photo_name),
    )
    _timeline(c, a["site_id"], alert_id, "inspection_saved", f"확인 결과: {label} / 조치: {action}" + (f" / 메모: {notes}" if notes else ""), user, outcome=label)
    if a["status"] == "inspecting":
        _set_status(c, a, "acting", user, "acting", "조치 중으로 변경했습니다.")
    _upsert_learning_from_alert(c, a, label, user)
    c.execute("UPDATE risk_events SET label=?, review_status='pending' WHERE alert_id=?", (LABEL_MAP[label], alert_id))
    audit(c, user, "alert.inspection", "alert", alert_id, {"label": label})
    return get_alert(c, user, alert_id)


def recheck(c, user: dict, alert_id: str, result: str, note: str = "") -> dict:
    require(user, "alerts.handle")
    a = _alert_or_404(c, user, alert_id)
    if a["status"] != "acting":
        raise ApiError(409, "조치 중인 경보만 재확인할 수 있습니다.", "invalid_state")
    if result not in ("resolved", "continuing"):
        raise ApiError(422, "재확인 결과를 선택해 주세요.", "validation", {"result": "이상 없음 또는 이상 지속 중에서 선택해 주세요."})
    text = "재확인 결과: 이상 없음(안전조치 완료 확인)" if result == "resolved" else "재확인 결과: 이상 지속, 추가 조치 필요"
    _timeline(c, a["site_id"], alert_id, "recheck", text + (f" / {note}" if note else ""), user, outcome=result)
    audit(c, user, "alert.recheck", "alert", alert_id, {"result": result})
    return get_alert(c, user, alert_id)


def complete(c, user: dict, alert_id: str) -> dict:
    require(user, "alerts.handle")
    a = _alert_or_404(c, user, alert_id)
    if a["status"] != "acting":
        raise ApiError(409, "조치 중인 경보만 완료 처리할 수 있습니다.", "invalid_state")
    insp = one(c, "SELECT * FROM inspections WHERE alert_id=? ORDER BY id DESC LIMIT 1", (alert_id,))
    if not insp:
        raise ApiError(409, "현장 확인 결과가 저장되지 않아 완료할 수 없습니다.", "invalid_state")
    last_re = one(c, "SELECT * FROM interventions WHERE alert_id=? AND action='recheck' ORDER BY id DESC LIMIT 1", (alert_id,))
    needs_recheck = (
        a["kind"] in ("emergency", "sos")
        or a["severity"] in ("warning", "priority", "emergency")
        or insp["label"] in ("위험행동", "아차사고", "사고")
    )
    if needs_recheck and not (last_re and last_re["outcome"] == "resolved"):
        raise ApiError(409, "재확인 결과(이상 없음)를 기록한 뒤 완료할 수 있습니다. 점수 하락이나 작업자 응답만으로 경보를 종료하지 않습니다.", "recheck_required")
    _set_status(c, a, "done", user, "completed", "경보를 완료 처리했습니다.")
    c.execute("UPDATE risk_events SET review_status='pending' WHERE alert_id=?", (alert_id,))
    audit(c, user, "alert.complete", "alert", alert_id)
    return get_alert(c, user, alert_id)


def _upsert_learning_from_alert(c, a: dict, label: str, user: dict) -> None:
    w = one(c, "SELECT * FROM workers WHERE id=?", (a["worker_id"],))
    det = jl(a["detail"], {})
    summary = {
        "severity": a["severity"],
        "score": a["score"],
        "reasons": jl(a["reasons"], [])[:3],
        "sensors_out": [pl for pl, s in (det.get("sensors") or {}).items() if s.get("deviations")],
        "alert_id": a["id"],
        "field_check": label,
    }
    existing = one(c, "SELECT id FROM learning_records WHERE alert_id=?", (a["id"],))
    note = "현장 확인 결과를 바탕으로 제안된 라벨입니다. 검토·승인 전에는 학습 데이터로 사용하지 않습니다."
    if existing:
        c.execute(
            "UPDATE learning_records SET label=?, summary=?, review_status='pending', reviewer_id=NULL, reviewed_at=NULL, note=? WHERE id=?",
            (LABEL_MAP[label], jd(summary), note, existing["id"]),
        )
    else:
        c.execute(
            "INSERT INTO learning_records(site_id,worker_id,trade,work_state,source,quality,label,review_status,ts,alert_id,summary,note) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            (a["site_id"], a["worker_id"], w["trade"], det.get("work_state", w["work_state"]), a["source"], w["quality"], LABEL_MAP[label], "pending", now_iso(), a["id"], jd(summary), note),
        )


# ------------------------------------------------------------------ 작업자 응답 / 확인 요청


def worker_response(c, user: dict, worker_id: str, response: str) -> dict:
    w = one(c, "SELECT * FROM workers WHERE id=? AND site_id=?", (worker_id, user["site_id"]))
    if not w:
        raise ApiError(404, "작업자를 찾을 수 없습니다.", "not_found")
    proxy = False
    if user["role"] == "worker":
        if user.get("worker_id") != worker_id:
            raise ApiError(403, "본인 응답만 등록할 수 있습니다.", "forbidden")
    else:
        require(user, "worker.proxy")
        proxy = True
    if response not in ("ack", "help"):
        raise ApiError(422, "응답 유형이 올바르지 않습니다.", "validation", {"response": "확인했습니다 또는 도움이 필요합니다 중에서 선택해 주세요."})
    ts = now_iso()
    text = "작업자가 '확인했습니다'로 응답했습니다." if response == "ack" else "작업자가 '도움이 필요합니다'로 응답했습니다."
    if proxy:
        text += f" (시연용 대리 입력: {user['display_name']})"
    open_a = rows(c, "SELECT * FROM alerts WHERE worker_id=? AND status!='done'", (worker_id,))
    for a in open_a:
        _timeline(c, a["site_id"], a["id"], "worker_response", text, None if proxy else user, outcome=response)
    c.execute("UPDATE notifications SET acknowledged_at=? WHERE worker_id=? AND audience='worker' AND acknowledged_at IS NULL", (ts, worker_id))
    if response == "help":
        c.execute(
            "INSERT INTO notifications(site_id,alert_id,worker_id,audience,channel,severity,message,created_at,delivered,kind) VALUES(?,?,?,?,?,?,?,?,?,?)",
            (w["site_id"], open_a[0]["id"] if open_a else None, worker_id, "manager", "web", "emergency", f"[{w['alias']}] 작업자가 도움이 필요하다고 응답했습니다. 즉시 확인해 주세요.", ts,
             1 if core.hub.has_listener(w["site_id"], role="safety_manager") else 0, "worker_help"),
        )
    audit(c, user, "worker.response", "worker", worker_id, {"response": response, "proxy": proxy})
    core.hub.publish(w["site_id"], "alert", {"event": "worker_response", "worker_id": worker_id, "response": response})
    return {
        "ok": True,
        "message": text,
        "note": "작업자 응답은 이력에만 기록됩니다. 관리자 경보는 자동으로 종료되지 않습니다.",
        "open_alerts": len(open_a),
    }


def check_request(c, user: dict, worker_id: str) -> dict:
    require(user, "alerts.handle")
    w = _worker_or_404(c, user, worker_id)
    ts = now_iso()
    c.execute(
        "INSERT INTO notifications(site_id,alert_id,worker_id,audience,channel,severity,message,created_at,delivered,kind) VALUES(?,?,?,?,?,?,?,?,?,?)",
        (w["site_id"], None, worker_id, "worker", "web", "caution", "안전관리자가 확인을 요청했습니다. 안전한 장소에서 작업 상태를 확인하고 응답해 주세요.", ts,
         1 if core.hub.has_listener(w["site_id"], role="worker", worker_id=worker_id) else 0, "check_request"),
    )
    audit(c, user, "worker.check_request", "worker", worker_id)
    core.hub.publish(w["site_id"], "alert", {"event": "check_request", "worker_id": worker_id})
    return {"ok": True, "message": f"{w['alias']}에게 확인 요청을 보냈습니다."}


def notifications(c, user: dict, limit: int = 30) -> dict:
    if user["role"] == "worker":
        r = rows(c, "SELECT * FROM notifications WHERE site_id=? AND audience='worker' AND worker_id=? ORDER BY created_at DESC, id DESC LIMIT ?", (user["site_id"], user.get("worker_id"), limit))
    elif user["role"] == "site_manager":
        r = rows(c, "SELECT * FROM notifications WHERE site_id=? AND audience IN ('manager','backup') ORDER BY created_at DESC, id DESC LIMIT ?", (user["site_id"], limit))
    else:
        r = rows(c, "SELECT * FROM notifications WHERE site_id=? AND audience IN ('manager') ORDER BY created_at DESC, id DESC LIMIT ?", (user["site_id"], limit))
    open_count = 0
    if user["role"] != "worker":
        open_count = one(c, "SELECT COUNT(*) AS n FROM alerts WHERE site_id=? AND status!='done'", (user["site_id"],))["n"]
    return {"items": r, "open_alerts": open_count, "push_supported": False, "note": "모바일 푸시는 MVP에서 지원하지 않습니다. 웹 화면과 브라우저 소리로 알립니다."}


def escalate_unacknowledged(c) -> int:
    """미접수 긴급/우선 확인 경보를 대체 담당자에게 재알림한다."""
    n = 0
    for site in rows(c, "SELECT id FROM sites"):
        s = get_settings(c, site["id"])
        limit = s["escalate_after_sec"]
        for a in rows(c, "SELECT * FROM alerts WHERE site_id=? AND status='new' AND renotified=0 AND severity IN ('priority','emergency')", (site["id"],)):
            if (now() - parse_iso(a["created_at"])).total_seconds() < limit:
                continue
            w = one(c, "SELECT * FROM workers WHERE id=?", (a["worker_id"],))
            ts = now_iso()
            c.execute("UPDATE alerts SET renotified=1 WHERE id=?", (a["id"],))
            c.execute(
                "INSERT INTO notifications(site_id,alert_id,worker_id,audience,channel,severity,message,created_at,delivered,kind) VALUES(?,?,?,?,?,?,?,?,?,?)",
                (a["site_id"], a["id"], a["worker_id"], "backup", "web", a["severity"],
                 f"[재알림] {w['alias']} {SEVERITY_KO[a['severity']]} 경보가 {limit}초 이상 미접수 상태입니다. 대체 담당자({s['recipients']['backup']})가 확인해 주세요.", ts,
                 1 if core.hub.has_listener(a["site_id"], role="site_manager") else 0, "renotify"),
            )
            _timeline(c, a["site_id"], a["id"], "renotify", f"미접수로 대체 담당자({s['recipients']['backup']})에게 재알림했습니다.")
            core.hub.publish(a["site_id"], "alert", {"event": "renotify", "alert_id": a["id"], "worker_id": a["worker_id"], "severity": a["severity"]})
            n += 1
    return n
