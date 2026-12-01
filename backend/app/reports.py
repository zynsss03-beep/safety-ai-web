"""조회·집계 로직: 대시보드, 예방 모니터링, 신호, 학습, 통계, 기준 프로필, 수동 입력 이력."""
from __future__ import annotations

from collections import defaultdict
from datetime import timedelta

from . import core, engine
from .core import jd, jl, now, now_iso, one, parse_iso, rows
from .defaults import AXES, PLACEMENT_LABEL, PLACEMENTS, TRADES, UNITS, WORK_STATE_LABEL, WORK_STATES, half_width
from .services import (
    INSPECTION_LABELS,
    LEARNING_LABELS,
    SEVERITY_KO,
    SOURCE_KO,
    STATUS_KO,
    ApiError,
    _alert_row,
    _assessment_view,
    _site_context,
    _worker_or_404,
    audit,
    get_settings,
    list_alerts,
    list_workers,
    load_profiles,
    require,
    set_setting,
)

# ------------------------------------------------------------------ 대시보드


def dashboard(c, user: dict, trade=None, zone=None, status=None, q=None, range_: str = "1h") -> dict:
    require(user, "dashboard")
    allw = list_workers(c, user)
    counts = {"total": len(allw), "normal": 0, "caution": 0, "warning": 0, "priority": 0, "emergency": 0, "attention": 0}
    for w in allw:
        s = w["status"]
        if s == "normal":
            counts["normal"] += 1
        elif s == "caution":
            counts["caution"] += 1
        elif s == "warning":
            counts["warning"] += 1
        elif s == "priority":
            counts["priority"] += 1
        elif s == "emergency":
            counts["emergency"] += 1
        else:
            counts["attention"] += 1
    open_alerts = one(c, "SELECT COUNT(*) AS n FROM alerts WHERE site_id=? AND status!='done'", (user["site_id"],))["n"]
    unprocessed = one(c, "SELECT COUNT(*) AS n FROM alerts WHERE site_id=? AND status='new'", (user["site_id"],))["n"]
    counts["open_alerts"] = open_alerts
    counts["unprocessed"] = unprocessed

    workers = list_workers(c, user, trade=trade, zone=zone, status=status, q=q)
    alerts = list_alerts(c, user, trade=trade, zone=zone)[:10]

    window, bucket = {"10m": (600, 60), "1h": (3600, 300), "1d": (86400, 1800)}.get(range_, (3600, 300))
    since = core.iso(now() - timedelta(seconds=window))
    buckets: dict[int, list] = defaultdict(list)
    for r in rows(c, "SELECT ts,score FROM risk_assessments WHERE site_id=? AND ts>=? AND score IS NOT NULL AND series_id!='deleted'", (user["site_id"], since)):
        k = int(parse_iso(r["ts"]).timestamp() // bucket)
        buckets[k].append(r["score"])
    points = [
        {"t": core.iso(parse_iso("1970-01-01T00:00:00Z") + timedelta(seconds=k * bucket)), "avg": round(sum(v) / len(v), 1), "max": round(max(v), 1), "count": len(v)}
        for k, v in sorted(buckets.items())
    ]
    markers = [
        {"t": a["created_at"], "severity": a["severity"], "id": a["id"], "worker": a["worker_alias"]}
        for a in list_alerts(c, user, date_from=since)
    ]
    ctx = _site_context(c, user["site_id"])
    zones = []
    for z in sorted(ctx["zones"].values(), key=lambda z: (z["gy"], z["gx"])):
        located = [w for w in allw if w["location"] and w["location"]["zone_id"] == z["id"]]
        zones.append(
            {
                "id": z["id"],
                "name": z["name"],
                "gx": z["gx"],
                "gy": z["gy"],
                "total": len(located),
                "emergency": sum(1 for w in located if w["status"] == "emergency"),
                "warning": sum(1 for w in located if w["status"] in ("warning", "priority")),
                "caution": sum(1 for w in located if w["status"] == "caution"),
                "attention": sum(1 for w in located if w["status"] in ("unknown", "disconnected")),
                "workers": [
                    {"id": w["id"], "alias": w["alias"], "status": w["status"], "status_label": w["status_label"], "ts": w["location"]["ts"], "source": w["location"]["source"]}
                    for w in located
                ],
            }
        )
    unlocated = [{"id": w["id"], "alias": w["alias"], "status": w["status"]} for w in allw if not w["location"]]
    last_updated = max((w["last_seen"] for w in allw if w["last_seen"]), default=None)
    s = get_settings(c, user["site_id"])
    return {
        "counts": counts,
        "workers": workers,
        "alerts": alerts,
        "trend": {"range": range_, "bucket_sec": bucket, "points": points, "markers": markers, "thresholds": {"caution": s["thresholds"]["caution_score"], "warning": s["thresholds"]["warning_score"], "priority": s["thresholds"]["priority_score"]}},
        "zones": zones,
        "unlocated": unlocated,
        "last_updated": last_updated,
        "data_mode": s["data_mode"],
        "rising": _rising(c, user, allw)[:5],
        "score_note": "상대적 위험징후 지표(0~100): 사고 발생 확률이 아닌 입력 신호의 기준 이탈 정도입니다.",
    }


def _deltas(c, site_id: str) -> dict:
    since = core.iso(now() - timedelta(minutes=12))
    series: dict[str, list] = defaultdict(list)
    for r in rows(c, "SELECT worker_id,ts,score FROM risk_assessments WHERE site_id=? AND ts>=? AND score IS NOT NULL AND series_id!='deleted' ORDER BY ts, id", (site_id, since)):
        series[r["worker_id"]].append((parse_iso(r["ts"]), r["score"]))
    out = {}
    for wid, pts in series.items():
        cur_ts, cur = pts[-1]
        d = {}
        for label, sec in (("10s", 10), ("1m", 60), ("5m", 300)):
            base = None
            for t, sc in reversed(pts):
                if t <= cur_ts - timedelta(seconds=sec):
                    base = sc
                    break
            d[label] = round(cur - base, 1) if base is not None else None
        out[wid] = {"current": cur, "ts": pts[-1][0], "delta": d}
    return out


def _rising(c, user, allw) -> list:
    d = _deltas(c, user["site_id"])
    out = []
    for w in allw:
        x = d.get(w["id"])
        if x and x["delta"]["5m"] is not None and x["delta"]["5m"] > 3:
            out.append({"id": w["id"], "alias": w["alias"], "status": w["status"], "score": w["score"], "delta_5m": x["delta"]["5m"]})
    out.sort(key=lambda r: -r["delta_5m"])
    return out


# ------------------------------------------------------------------ 예방 모니터링


def prevention_list(c, user: dict, trade=None, zone=None, work_state=None, q=None, status=None) -> list[dict]:
    require(user, "prevention")
    ws = list_workers(c, user, trade=trade, zone=zone, work_state=work_state, q=q, status=status)
    d = _deltas(c, user["site_id"])
    for w in ws:
        x = d.get(w["id"])
        w["delta"] = x["delta"] if x else {"10s": None, "1m": None, "5m": None}
    return ws


def risk_trend(c, user: dict, worker_id: str, minutes: int = 30) -> dict:
    w = _worker_or_404(c, user, worker_id)
    since = core.iso(now() - timedelta(minutes=minutes))
    pts = rows(
        c,
        "SELECT ts,score,status,source FROM risk_assessments WHERE worker_id=? AND ts>=? AND series_id!='deleted' ORDER BY ts DESC, id DESC LIMIT 300",
        (worker_id, since),
    )
    pts.reverse()
    last = one(c, "SELECT * FROM risk_assessments WHERE worker_id=? AND series_id!='deleted' ORDER BY ts DESC, id DESC LIMIT 1", (worker_id,))
    d = _deltas(c, user["site_id"]).get(worker_id)
    view = _assessment_view(last) if last else None
    prof = load_profiles(c, user["site_id"], w["trade"], (last or {}).get("work_state", w["work_state"]) if last else w["work_state"])
    diffs = []
    if view:
        for pl, s in (view["sensors"] or {}).items():
            vals = s.get("values")
            p = prof.get(pl)
            if not vals or not p:
                continue
            for a in AXES:
                if a not in p:
                    continue
                lo, hi = p[a]["min"], p[a]["max"]
                center, half = (lo + hi) / 2, (hi - lo) / 2
                diffs.append({"placement": pl, "label": PLACEMENT_LABEL[pl], "axis": a, "value": vals[a], "center": round(center, 3), "diff": round(vals[a] - center, 3), "diff_ratio": round((vals[a] - center) / half, 2) if half else None, "unit": UNITS[a]})
    diffs.sort(key=lambda x: -abs(x["diff_ratio"] or 0))
    return {
        "worker_id": worker_id,
        "points": pts,
        "delta": d["delta"] if d else {"10s": None, "1m": None, "5m": None},
        "latest": view,
        "baseline_diffs": diffs[:8],
        "data_quality": {
            "quality": view["quality"] if view else "unavailable",
            "valid_samples": len(pts),
            "last_seen": w["last_seen"],
            "analyzed_sensors": view["analyzed_sensors"] if view else 0,
        },
        "notice": "관측된 움직임 변화이며 피로·질병·사고를 확정하지 않습니다.",
        "baseline_note": "정상 기준선은 공종·작업 상태별 기준 프로필(데모 초기값)입니다. 개인 기준선은 데이터 부족으로 적용하지 않았습니다.",
    }


# ------------------------------------------------------------------ 센서 신호


def signals(c, user: dict, worker_id: str, minutes: int = 60, limit: int = 240) -> dict:
    w = _worker_or_404(c, user, worker_id)
    prof = load_profiles(c, user["site_id"], w["trade"], w["work_state"])
    since = core.iso(now() - timedelta(minutes=minutes))
    out = {}
    for pl in PLACEMENTS:
        pts = rows(
            c,
            "SELECT ts,ax,ay,az,gx,gy,gz,source,sequence FROM sensor_samples WHERE worker_id=? AND placement=? AND ts>=? "
            "AND (batch_id IS NULL OR batch_id NOT IN (SELECT batch_id FROM manual_sensor_entries WHERE worker_id=? AND deleted_at IS NOT NULL)) "
            "ORDER BY ts DESC, id DESC LIMIT ?",
            (worker_id, pl, since, worker_id, limit),
        )
        pts.reverse()
        p = prof.get(pl)
        band = None
        if p and len(p) == 6:
            band = {a: {"min": p[a]["min"], "max": p[a]["max"], "unit": UNITS[a]} for a in AXES}
        for pt in pts:
            pt["out"] = [a for a in AXES if band and (pt[a] > band[a]["max"] or pt[a] < band[a]["min"])]
        out[pl] = {
            "label": PLACEMENT_LABEL[pl],
            "points": pts,
            "band": band,
            "profile_version": max((p[a]["version"] for a in p), default=None) if p else None,
            "sources": sorted({SOURCE_KO.get(x["source"], x["source"]) for x in pts}),
        }
    return {
        "worker_id": worker_id,
        "minutes": minutes,
        "work_state": w["work_state"],
        "work_state_label": WORK_STATE_LABEL[w["work_state"]],
        "placements": out,
        "units": {"acc": "m/s²", "gyro": "rad/s"},
        "sampling_note": "수동 입력·시나리오 샘플은 입력 순서대로 표시되며 실제 25Hz 센서 데이터가 아닙니다.",
    }


# ------------------------------------------------------------------ 수동 입력 이력


def manual_history(c, user: dict, worker_id: str, limit: int = 30) -> list[dict]:
    _worker_or_404(c, user, worker_id)
    rs = rows(
        c,
        "SELECT * FROM risk_assessments WHERE worker_id=? AND source='manual' AND series_id!='deleted' ORDER BY ts DESC, id DESC LIMIT ?",
        (worker_id, limit),
    )
    out = []
    for r in rs:
        v = _assessment_view(r)
        who = one(c, "SELECT u.display_name FROM manual_sensor_entries m LEFT JOIN users u ON u.id=m.entered_by WHERE m.batch_id=? LIMIT 1", (r["batch_id"],))
        v["entered_by"] = (who or {}).get("display_name")
        out.append(v)
    return out


def delete_manual_batch(c, user: dict, worker_id: str, batch_id: str) -> dict:
    require(user, "manual.delete")
    _worker_or_404(c, user, worker_id)
    r = one(c, "SELECT id FROM risk_assessments WHERE worker_id=? AND batch_id=? AND source='manual' AND site_id=?", (worker_id, batch_id, user["site_id"]))
    if not r:
        raise ApiError(404, "삭제할 입력 기록을 찾을 수 없습니다.", "not_found")
    c.execute("UPDATE manual_sensor_entries SET deleted_at=? WHERE batch_id=?", (now_iso(), batch_id))
    c.execute("UPDATE risk_assessments SET series_id='deleted' WHERE batch_id=? AND worker_id=?", (batch_id, worker_id))
    audit(c, user, "manual_entry.delete", "manual_batch", batch_id, {"worker": worker_id})
    return {"ok": True}


# ------------------------------------------------------------------ 기준 프로필


def list_profiles(c, user: dict, trade=None, work_state=None, placement=None) -> list[dict]:
    require(user, "profiles.read")
    sql = "SELECT * FROM sensor_threshold_profiles WHERE site_id=?"
    args: list = [user["site_id"]]
    for col, val in (("trade", trade), ("work_state", work_state), ("placement", placement)):
        if val:
            sql += f" AND {col}=?"
            args.append(val)
    sql += " ORDER BY trade, work_state, placement, axis"
    return rows(c, sql, args)


def profile_combos(c, user: dict) -> list[dict]:
    require(user, "profiles.read")
    have = {(r["trade"], r["work_state"]): r for r in rows(c, "SELECT trade,work_state,COUNT(*) n, MAX(version) v, MAX(updated_at) u, MIN(is_demo) demo FROM sensor_threshold_profiles WHERE site_id=? AND active=1 GROUP BY trade,work_state", (user["site_id"],))}
    out = []
    for t in TRADES:
        for s in WORK_STATES:
            r = have.get((t, s))
            out.append({"trade": t, "work_state": s, "work_state_label": WORK_STATE_LABEL[s], "configured": bool(r and r["n"] >= 18), "count": r["n"] if r else 0, "version": r["v"] if r else None, "updated_at": r["u"] if r else None, "is_demo": bool(r["demo"]) if r else None})
    return out


def _check_range(mn, mx, axis: str) -> tuple[float, float]:
    fields = {}
    try:
        mn_f = float(mn)
    except (TypeError, ValueError):
        fields["min_value"] = "숫자로 입력해 주세요."
        mn_f = 0.0
    try:
        mx_f = float(mx)
    except (TypeError, ValueError):
        fields["max_value"] = "숫자로 입력해 주세요."
        mx_f = 0.0
    if not fields and mn_f >= mx_f:
        fields["min_value"] = "하한은 상한보다 작아야 합니다."
    if not fields:
        lim = 156.9 if axis in ("ax", "ay", "az") else 34.9
        if abs(mn_f) > lim or abs(mx_f) > lim:
            fields["max_value"] = f"허용 범위(±{lim} {UNITS[axis]})를 벗어났습니다."
    if fields:
        raise ApiError(422, "기준값을 확인해 주세요. 잘못된 기준은 저장하지 않았습니다.", "validation", fields)
    return mn_f, mx_f


def update_profile(c, user: dict, pid: int, min_value, max_value, reason: str, active: bool | None = None) -> dict:
    require(user, "profiles.write")
    p = one(c, "SELECT * FROM sensor_threshold_profiles WHERE id=? AND site_id=?", (pid, user["site_id"]))
    if not p:
        raise ApiError(404, "기준 프로필을 찾을 수 없습니다.", "not_found")
    if not (reason or "").strip():
        raise ApiError(422, "변경 사유를 입력해 주세요.", "validation", {"reason": "변경 사유는 필수입니다."})
    mn, mx = _check_range(min_value, max_value, p["axis"])
    ver = p["version"] + 1
    c.execute(
        "INSERT INTO profile_versions(site_id,profile_id,version,old_min,old_max,new_min,new_max,reason,actor_id,ts) VALUES(?,?,?,?,?,?,?,?,?,?)",
        (p["site_id"], pid, ver, p["min_value"], p["max_value"], mn, mx, reason, user["id"], now_iso()),
    )
    c.execute(
        "UPDATE sensor_threshold_profiles SET min_value=?, max_value=?, version=?, is_demo=0, updated_by=?, updated_at=?, reason=?, active=COALESCE(?,active) WHERE id=?",
        (mn, mx, ver, user["id"], now_iso(), reason, None if active is None else int(active), pid),
    )
    audit(c, user, "profile.update", "profile", pid, {"old": [p["min_value"], p["max_value"]], "new": [mn, mx], "version": ver, "reason": reason})
    return one(c, "SELECT * FROM sensor_threshold_profiles WHERE id=?", (pid,))


def bulk_update_profiles(c, user: dict, updates: list[dict], reason: str) -> list[dict]:
    require(user, "profiles.write")
    if not (reason or "").strip():
        raise ApiError(422, "변경 사유를 입력해 주세요.", "validation", {"reason": "변경 사유는 필수입니다."})
    out = []
    for u in updates:
        out.append(update_profile(c, user, int(u["id"]), u["min_value"], u["max_value"], reason))
    return out


def clone_profiles(c, user: dict, from_trade: str, from_state: str, to_trade: str, to_state: str, reason: str) -> dict:
    require(user, "profiles.write")
    if not (reason or "").strip():
        raise ApiError(422, "변경 사유를 입력해 주세요.", "validation", {"reason": "변경 사유는 필수입니다."})
    if to_trade not in TRADES or to_state not in WORK_STATES:
        raise ApiError(422, "공종 또는 작업 상태가 올바르지 않습니다.", "validation")
    if one(c, "SELECT id FROM sensor_threshold_profiles WHERE site_id=? AND trade=? AND work_state=? LIMIT 1", (user["site_id"], to_trade, to_state)):
        raise ApiError(409, "이미 기준 프로필이 있습니다. 개별 값을 수정해 주세요.", "exists")
    src = rows(c, "SELECT * FROM sensor_threshold_profiles WHERE site_id=? AND trade=? AND work_state=? AND active=1", (user["site_id"], from_trade, from_state))
    if not src:
        raise ApiError(404, "복사할 원본 기준 프로필이 없습니다.", "not_found")
    ts = now_iso()
    for p in src:
        c.execute(
            "INSERT INTO sensor_threshold_profiles(site_id,placement,trade,work_state,axis,min_value,max_value,unit,version,active,is_demo,updated_by,updated_at,reason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (user["site_id"], p["placement"], to_trade, to_state, p["axis"], p["min_value"], p["max_value"], p["unit"], 1, 1, 0, user["id"], ts, reason),
        )
    audit(c, user, "profile.create", "profile_set", f"{to_trade}/{to_state}", {"from": f"{from_trade}/{from_state}", "reason": reason})
    return {"ok": True, "created": len(src)}


def profile_history(c, user: dict, pid: int) -> list[dict]:
    require(user, "profiles.read")
    if not one(c, "SELECT id FROM sensor_threshold_profiles WHERE id=? AND site_id=?", (pid, user["site_id"])):
        raise ApiError(404, "기준 프로필을 찾을 수 없습니다.", "not_found")
    return rows(
        c,
        "SELECT v.*, u.display_name AS actor FROM profile_versions v LEFT JOIN users u ON u.id=v.actor_id WHERE v.profile_id=? ORDER BY v.id DESC",
        (pid,),
    )


# ------------------------------------------------------------------ 학습 관리


def learning_status(c, user: dict) -> dict:
    require(user, "learning.read")
    sid = user["site_id"]
    recs = rows(c, "SELECT review_status, trade, source, label FROM learning_records WHERE site_id=?", (sid,))
    by = lambda k: _count(recs, k)  # noqa: E731
    assess = rows(c, "SELECT a.source, w.trade, a.worker_id FROM risk_assessments a JOIN workers w ON w.id=a.worker_id WHERE a.site_id=? AND a.series_id!='deleted'", (sid,))
    per_worker: dict[str, int] = defaultdict(int)
    for a in assess:
        per_worker[a["worker_id"]] += 1
    top = sorted(per_worker.items(), key=lambda x: -x[1])[:8]
    return {
        "records": {
            "total": len(recs),
            "pending": sum(1 for r in recs if r["review_status"] == "pending"),
            "approved": sum(1 for r in recs if r["review_status"] == "approved"),
            "rejected": sum(1 for r in recs if r["review_status"] == "rejected"),
        },
        "collected": {"windows": len(assess), "by_trade": _count(assess, "trade"), "by_source": {SOURCE_KO.get(k, k): v for k, v in _count(assess, "source").items()}, "by_worker": [{"worker_id": k, "count": v} for k, v in top]},
        "by_trade": by("trade"),
        "by_label": by("label"),
        "by_source": {SOURCE_KO.get(k, k): v for k, v in by("source").items()},
        "hardware_records": sum(1 for a in assess if a["source"] == "hardware"),
        "model": {
            "mode": "rule_based",
            "label": "규칙 기반 모드",
            "status": "데이터 부족",
            "message": "학습 모델이 활성화되지 않았습니다. 현재 판정은 정상 기준 프로필과의 비교 규칙으로 동작하며 AI 모델이 동작하는 것이 아닙니다.",
            "versions": [],
            "metrics": None,
            "rollback_note": "모델 승인·롤백은 상용 단계(P2) 기능입니다.",
        },
        "notice": "수동 입력·시뮬레이션 데이터는 실제 하드웨어 학습 데이터와 구분되며 자동으로 학습셋에 편입되지 않습니다. 미확인 경보는 정상 라벨로 편입하지 않습니다.",
        "labels": LEARNING_LABELS,
    }


def _count(items: list[dict], key: str) -> dict:
    out: dict = defaultdict(int)
    for i in items:
        out[i[key]] += 1
    return dict(out)


def learning_records(c, user: dict, review_status=None, trade=None, label=None, source=None, limit: int = 200) -> list[dict]:
    require(user, "learning.read")
    sql = "SELECT l.*, w.alias, u.display_name AS reviewer FROM learning_records l LEFT JOIN workers w ON w.id=l.worker_id LEFT JOIN users u ON u.id=l.reviewer_id WHERE l.site_id=?"
    args: list = [user["site_id"]]
    for col, v in (("review_status", review_status), ("trade", trade), ("label", label), ("source", source)):
        if v:
            sql += f" AND l.{col}=?"
            args.append(v)
    sql += " ORDER BY l.ts DESC LIMIT ?"
    args.append(limit)
    out = []
    for r in rows(c, sql, args):
        r["summary"] = jl(r["summary"], {})
        r["source_label"] = SOURCE_KO.get(r["source"], r["source"])
        r["hardware_eligible"] = r["source"] == "hardware"
        out.append(r)
    return out


def review_record(c, user: dict, rid: int, decision: str, label: str | None, note: str = "") -> dict:
    require(user, "learning.review")
    r = one(c, "SELECT * FROM learning_records WHERE id=? AND site_id=?", (rid, user["site_id"]))
    if not r:
        raise ApiError(404, "검토 대상을 찾을 수 없습니다.", "not_found")
    if decision not in ("approve", "reject"):
        raise ApiError(422, "승인 또는 반려를 선택해 주세요.", "validation", {"decision": "승인 또는 반려를 선택해 주세요."})
    if label and label not in LEARNING_LABELS:
        raise ApiError(422, "라벨이 올바르지 않습니다.", "validation", {"label": "목록에서 선택해 주세요."})
    new_label = label or r["label"]
    c.execute(
        "UPDATE learning_records SET label=?, review_status=?, reviewer_id=?, reviewed_at=?, note=? WHERE id=?",
        (new_label, "approved" if decision == "approve" else "rejected", user["id"], now_iso(), note or r["note"], rid),
    )
    c.execute("UPDATE risk_events SET review_status=?, label=? WHERE alert_id=?", ("approved" if decision == "approve" else "rejected", new_label, r["alert_id"]))
    audit(c, user, f"learning.{decision}", "learning_record", rid, {"label": new_label})
    core.hub.publish(user["site_id"], "learning", {"event": decision, "id": rid})
    return one(c, "SELECT * FROM learning_records WHERE id=?", (rid,))


# ------------------------------------------------------------------ 통계


def analytics(c, user: dict, days: int = 14) -> dict:
    require(user, "analytics")
    sid = user["site_id"]
    since = core.iso(now() - timedelta(days=days))
    alerts = rows(c, "SELECT a.*, w.trade FROM alerts a LEFT JOIN workers w ON w.id=a.worker_id WHERE a.site_id=? AND a.created_at>=?", (sid, since))
    ids = [a["id"] for a in alerts]
    ack_ts: dict[str, str] = {}
    for r in rows(c, "SELECT alert_id, MIN(ts) t FROM interventions WHERE site_id=? AND action='acknowledged' GROUP BY alert_id", (sid,)):
        ack_ts[r["alert_id"]] = r["t"]
    insp = {r["alert_id"]: r["label"] for r in rows(c, "SELECT alert_id, label FROM inspections WHERE site_id=? ORDER BY id", (sid,))}

    today = now().astimezone(core.KST).date()
    days_list = [(today - timedelta(days=i)).strftime("%Y-%m-%d") for i in range(days - 1, -1, -1)]
    daily = {d: {"date": d, "total": 0, "caution": 0, "warning": 0, "priority": 0, "emergency": 0, "disconnected": 0, "_ack": [], "_done": []} for d in days_list}
    by_status: dict[str, int] = defaultdict(int)
    by_trade: dict[str, int] = defaultdict(int)
    ack_mins, done_mins = [], []
    for a in alerts:
        d = core.kst_date(a["created_at"])
        if d in daily:
            daily[d]["total"] += 1
            daily[d][a["severity"]] += 1
        by_status[STATUS_KO[a["status"]]] += 1
        by_trade[a["trade"] or "미지정"] += 1
        cr = parse_iso(a["created_at"])
        if a["id"] in ack_ts:
            m = (parse_iso(ack_ts[a["id"]]) - cr).total_seconds() / 60
            ack_mins.append(m)
            if d in daily:
                daily[d]["_ack"].append(m)
        if a["completed_at"]:
            m = (parse_iso(a["completed_at"]) - cr).total_seconds() / 60
            done_mins.append(m)
            if d in daily:
                daily[d]["_done"].append(m)
    series = []
    for d in days_list:
        x = daily[d]
        x["avg_ack_min"] = round(sum(x["_ack"]) / len(x["_ack"]), 1) if x["_ack"] else None
        x["avg_done_min"] = round(sum(x["_done"]) / len(x["_done"]), 1) if x["_done"] else None
        x.pop("_ack")
        x.pop("_done")
        series.append(x)
    completed = [a for a in alerts if a["status"] == "done"]
    false_alarm = sum(1 for a in completed if insp.get(a["id"]) == "정상 작업")
    # 센서 데이터 가용률: 평가 품질 ok 비율 (일별)
    avail_days: dict[str, list] = defaultdict(list)
    for r in rows(c, "SELECT ts, quality FROM risk_assessments WHERE site_id=? AND ts>=? AND series_id!='deleted'", (sid, since)):
        avail_days[core.kst_date(r["ts"])].append(1 if r["quality"] == "ok" else 0)
    availability = [{"date": d, "rate": round(100 * sum(avail_days[d]) / len(avail_days[d]), 1) if avail_days.get(d) else None} for d in days_list]
    all_vals = [v for d in avail_days.values() for v in d]
    sensors = rows(c, "SELECT status FROM sensors WHERE site_id=?", (sid,))
    s = get_settings(c, sid)
    eff = s.get("effect_inputs")
    estimate = None
    if eff:
        try:
            saved = (float(eff["before_hours_per_day"]) - float(eff["after_hours_per_day"]) - float(eff["extra_hours_per_day"]))
            estimate = {
                "inputs": eff,
                "saved_hours_per_day": round(saved, 2),
                "saved_hours_total": round(saved * float(eff["working_days"]), 1),
                "saved_cost": round(saved * float(eff["working_days"]) * float(eff["hourly_rate"])),
                "formula": "(기존 점검시간 − 도입 후 점검시간 − 추가 확인·오경보 대응시간) × 적용 일수 × 인건비 단가",
                "label": "추정치(입력값 기반)",
            }
        except (KeyError, ValueError, TypeError):
            estimate = None
    return {
        "days": days,
        "period_note": "시뮬레이션 시드 데이터와 시연 중 생성된 기록을 포함합니다. 실제 현장 측정값이 아닙니다.",
        "cards": {
            "alerts": len(alerts),
            "completed": len(completed),
            "open": sum(1 for a in alerts if a["status"] != "done"),
            "avg_ack_min": round(sum(ack_mins) / len(ack_mins), 1) if ack_mins else None,
            "avg_done_min": round(sum(done_mins) / len(done_mins), 1) if done_mins else None,
            "false_alarm": false_alarm,
            "availability": round(100 * sum(all_vals) / len(all_vals), 1) if all_vals else None,
            "connected_now": round(100 * sum(1 for x in sensors if x["status"] == "connected") / len(sensors), 1) if sensors else None,
        },
        "daily": series,
        "by_status": [{"name": k, "value": v} for k, v in by_status.items()],
        "by_trade": [{"name": k, "value": v} for k, v in by_trade.items()],
        "availability": availability,
        "effect": {
            "measured": {
                "label": "실제 기록(경보 처리 이력에서 계산)",
                "avg_ack_min": round(sum(ack_mins) / len(ack_mins), 1) if ack_mins else None,
                "avg_done_min": round(sum(done_mins) / len(done_mins), 1) if done_mins else None,
                "false_alarm_handled": false_alarm,
            },
            "estimate": estimate,
        },
        "incident_metrics": None,
        "incident_note": "독립적인 사고·아차사고 기록이 없어 사고 감지율, 사전 경보 선행시간, 예방 사고 건수는 산출하지 않습니다.",
    }


def save_effect_inputs(c, user: dict, data: dict) -> dict:
    require(user, "analytics")
    if user["role"] == "site_manager":
        raise ApiError(403, "이 작업을 수행할 권한이 없습니다.", "forbidden")
    out = {}
    fields = {}
    for k in ("before_hours_per_day", "after_hours_per_day", "extra_hours_per_day", "working_days", "hourly_rate"):
        try:
            v = float(data.get(k))
            if v < 0:
                raise ValueError
            out[k] = v
        except (TypeError, ValueError):
            fields[k] = "0 이상의 숫자로 입력해 주세요."
    if fields:
        raise ApiError(422, "입력값을 확인해 주세요.", "validation", fields)
    set_setting(c, user["site_id"], "effect_inputs", out)
    audit(c, user, "settings.effect_inputs", "settings", "effect_inputs", out)
    return out


# ------------------------------------------------------------------ 설정/감사로그


def update_settings(c, user: dict, data: dict) -> dict:
    require(user, "settings.alerts")
    changed = {}
    if "thresholds" in data:
        t = data["thresholds"]
        cur = get_settings(c, user["site_id"])["thresholds"]
        new = dict(cur)
        fields = {}
        for k in ("caution_score", "warning_score", "priority_score", "persistence_n", "impact_acc", "still_samples"):
            if k in t:
                try:
                    new[k] = float(t[k]) if k == "impact_acc" else int(t[k])
                except (TypeError, ValueError):
                    fields[k] = "숫자로 입력해 주세요."
        if not fields and not (0 < new["caution_score"] < new["warning_score"] < new["priority_score"] <= 100):
            fields["caution_score"] = "점수 구간은 주의 < 사전 경고 < 우선 확인(100 이하) 순서여야 합니다."
        if not fields and (new["persistence_n"] < 1 or new["still_samples"] < 1):
            fields["persistence_n"] = "연속 횟수는 1 이상이어야 합니다."
        if fields:
            raise ApiError(422, "경보 설정을 확인해 주세요.", "validation", fields)
        set_setting(c, user["site_id"], "thresholds", new)
        changed["thresholds"] = new
    if "recipients" in data:
        set_setting(c, user["site_id"], "recipients", data["recipients"])
        changed["recipients"] = data["recipients"]
    if "retention_days" in data:
        try:
            d = int(data["retention_days"])
            if d < 1:
                raise ValueError
        except (TypeError, ValueError):
            raise ApiError(422, "보존기간은 1일 이상의 숫자여야 합니다.", "validation", {"retention_days": "1일 이상의 숫자"})
        set_setting(c, user["site_id"], "retention_days", d)
        changed["retention_days"] = d
    if "stale_after_sec" in data:
        d = int(data["stale_after_sec"])
        if d < 30:
            raise ApiError(422, "최신성 기준은 30초 이상이어야 합니다.", "validation", {"stale_after_sec": "30초 이상"})
        set_setting(c, user["site_id"], "stale_after_sec", d)
        changed["stale_after_sec"] = d
    if "data_mode" in data:
        if data["data_mode"] == "hardware":
            raise ApiError(409, "실제 센서 모드는 연동 준비 중이라 선택할 수 없습니다(P1). 수동 입력 또는 시나리오 재생을 선택해 주세요.", "not_available")
        if data["data_mode"] not in ("manual", "scenario"):
            raise ApiError(422, "데이터 모드가 올바르지 않습니다.", "validation", {"data_mode": "수동 입력 또는 시나리오 재생"})
        set_setting(c, user["site_id"], "data_mode", data["data_mode"])
        changed["data_mode"] = data["data_mode"]
    audit(c, user, "settings.update", "settings", user["site_id"], changed)
    core.hub.publish(user["site_id"], "settings", {"changed": list(changed)})
    return get_settings(c, user["site_id"])


def audit_logs(c, user: dict, limit: int = 100) -> list[dict]:
    require(user, "audit.read")
    r = rows(c, "SELECT * FROM audit_logs WHERE site_id=? ORDER BY id DESC LIMIT ?", (user["site_id"], limit))
    for x in r:
        x["detail"] = jl(x["detail"])
    return r


def list_users(c, user: dict) -> list[dict]:
    require(user, "settings.read")
    return rows(c, "SELECT id,username,display_name,role,worker_id FROM users WHERE site_id=? ORDER BY role, id", (user["site_id"],))


def list_zones(c, user: dict) -> list[dict]:
    return rows(c, "SELECT id,name,gx,gy FROM zones WHERE site_id=? ORDER BY gy,gx", (user["site_id"],))
