"""규칙 기반 위험징후 분석 엔진 (순수 함수, DB 비의존).

- 점수는 사고 발생 확률이 아니라 '기준선 이탈 정도'를 나타내는 상대적 지표(0~100)다.
- 실제 학습 모델이 아니다. 모델 상태는 항상 '규칙 기반 모드'로 표시한다.
- 입력 누락·기준 미설정은 절대 정상으로 처리하지 않고 '판단 불가'로 반환한다.
- 단일 충격값만으로 긴급 의심을 확정하지 않는다. 충격 이후 움직임 정지가 이어질 때만 긴급 의심.
"""
from __future__ import annotations

import math
from typing import Any

from .defaults import (
    ACC_AXES,
    AXES,
    DEFAULT_SETTINGS,
    GYRO_AXES,
    PLACEMENT_LABEL,
    PLACEMENTS,
    UNITS,
)

ACC_LIMIT = 156.9  # ±16g (m/s²)
GYRO_LIMIT = 34.9  # ±2000°/s (rad/s)
GRAVITY = 9.81

STATUS_LABEL = {
    "normal": "정상 범위",
    "caution": "주의",
    "warning": "사전 경고",
    "priority": "우선 확인",
    "emergency": "긴급 의심",
    "unknown": "판단 불가",
    "disconnected": "연결 끊김",
}
# 화면 정렬 및 통합 상태 결정용 순위 (높을수록 먼저 노출)
STATUS_RANK = {
    "normal": 0,
    "unknown": 1,
    "disconnected": 2,
    "caution": 3,
    "warning": 4,
    "priority": 5,
    "emergency": 6,
}
LEVEL_STATUS = {0: "normal", 1: "caution", 2: "warning", 3: "priority", 4: "emergency"}

FEATURE_LABEL = {
    "chest": "작업복 상체 기준 이탈",
    "left_shoe": "왼쪽 안전화 기준 이탈",
    "right_shoe": "오른쪽 안전화 기준 이탈",
    "asymmetry": "좌우 안전화 움직임 차이",
}


def cfg_of(settings: dict | None) -> dict:
    base = dict(DEFAULT_SETTINGS["thresholds"])
    if settings:
        base.update(settings)
    return base


# ---------------------------------------------------------------- 검증
class ValidationFailed(Exception):
    def __init__(self, errors: dict[str, str]):
        super().__init__("입력값 검증 실패")
        self.errors = errors


def _is_blank(v: Any) -> bool:
    return v is None or (isinstance(v, str) and v.strip() == "")


def parse_number(v: Any) -> float:
    if isinstance(v, bool):
        raise ValueError("bool")
    if isinstance(v, (int, float)):
        f = float(v)
    elif isinstance(v, str):
        f = float(v.strip())
    else:
        raise ValueError("type")
    if math.isnan(f) or math.isinf(f):
        raise ValueError("nan")
    return f


def validate_readings(readings: dict[str, Any]) -> tuple[dict[str, dict | None], dict[str, str]]:
    """센서 3개의 6축 입력값을 검증한다.

    - 센서 블록 전체가 비어 있으면 '센서 누락'으로 취급(None)한다. 정상으로 간주하지 않는다.
    - 일부만 비어 있거나 숫자가 아니거나 허용 범위를 넘으면 필드별 오류를 반환한다.
    """
    clean: dict[str, dict | None] = {}
    errors: dict[str, str] = {}
    for pl in PLACEMENTS:
        block = (readings or {}).get(pl)
        if block is None or (isinstance(block, dict) and all(_is_blank(block.get(a)) for a in AXES)):
            clean[pl] = None
            continue
        if not isinstance(block, dict):
            errors[pl] = "센서 입력 형식이 올바르지 않습니다."
            clean[pl] = None
            continue
        vals: dict[str, float] = {}
        for a in AXES:
            raw = block.get(a)
            key = f"{pl}.{a}"
            if _is_blank(raw):
                errors[key] = "값을 입력해 주세요. 센서를 사용하지 않으려면 6개 칸을 모두 비워 주세요."
                continue
            try:
                f = parse_number(raw)
            except (ValueError, TypeError):
                errors[key] = "숫자 형식으로 입력해 주세요. 예: 0.35"
                continue
            limit = ACC_LIMIT if a in ACC_AXES else GYRO_LIMIT
            if abs(f) > limit:
                errors[key] = f"허용 범위(±{limit} {UNITS[a]})를 벗어났습니다. 단위({UNITS[a]})를 확인해 주세요."
                continue
            vals[a] = round(f, 4)
        clean[pl] = vals if len([a for a in AXES if a in vals]) == 6 else None
    return clean, errors


# ---------------------------------------------------------------- 센서 단위 분석
def _mag(vals: dict, axes) -> float:
    return math.sqrt(sum(vals[a] ** 2 for a in axes))


def analyze_sensor(
    pl: str,
    values: dict | None,
    prof: dict | None,
    cfg: dict,
    disconnected: bool = False,
) -> dict:
    label = PLACEMENT_LABEL[pl]
    out: dict[str, Any] = {
        "placement": pl,
        "label": label,
        "state": "ok",
        "deviations": [],
        "feature": None,
        "out": False,
        "values": values,
        "acc_mag": None,
        "gyro_mag": None,
        "still": None,
        "profile_version": None,
    }
    if disconnected:
        out["state"] = "disconnected"
        return out
    if values is None:
        out["state"] = "missing"
        return out
    if not prof or any(a not in prof for a in AXES):
        out["state"] = "no_profile"
        return out

    ds = []
    versions = set()
    for a in AXES:
        p = prof[a]
        versions.add(p.get("version"))
        lo, hi = float(p["min"]), float(p["max"])
        half = (hi - lo) / 2.0
        v = values[a]
        excess = 0.0
        direction = None
        if v > hi:
            excess, direction = v - hi, "high"
        elif v < lo:
            excess, direction = lo - v, "low"
        ratio = (excess / half) if half > 0 else (1e9 if excess > 0 else 0.0)
        d = min(1.0, ratio / cfg["axis_norm"]) if excess > 0 else 0.0
        ds.append(d)
        if excess > 0:
            out["deviations"].append(
                {
                    "axis": a,
                    "value": v,
                    "min": lo,
                    "max": hi,
                    "unit": p.get("unit") or UNITS[a],
                    "direction": direction,
                    "excess": round(excess, 3),
                    "ratio": round(min(ratio, 99.0), 3),
                    "text": (
                        f"{label} {a}: 입력값 {v:g} {UNITS[a]}가 정상 기준 {lo:g}~{hi:g} {UNITS[a]}의 "
                        f"{'상한' if direction == 'high' else '하한'}을 {excess:.2f} {UNITS[a]} "
                        f"{'초과' if direction == 'high' else '미달'}했습니다."
                    ),
                }
            )
    out["out"] = bool(out["deviations"])
    out["feature"] = round(0.7 * max(ds) + 0.3 * (sum(ds) / len(ds)), 4)
    out["acc_mag"] = round(_mag(values, ACC_AXES), 3)
    out["gyro_mag"] = round(_mag(values, GYRO_AXES), 3)
    out["still"] = (
        abs(out["acc_mag"] - GRAVITY) <= cfg["still_acc_tol"] and out["gyro_mag"] <= cfg["still_gyro_max"]
    )
    out["profile_version"] = max(v for v in versions if v is not None) if versions - {None} else None
    out["_prof"] = prof
    return out


def _asymmetry(left: dict, right: dict, cfg: dict) -> tuple[float, float, dict]:
    pl, pr = left["_prof"], right["_prof"]

    def ref(prof, axes):
        return math.sqrt(sum(((float(prof[a]["max"]) - float(prof[a]["min"])) / 2.0) ** 2 for a in axes))

    acc_ref = (ref(pl, ACC_AXES) + ref(pr, ACC_AXES)) / 2.0
    gyro_ref = (ref(pl, GYRO_AXES) + ref(pr, GYRO_AXES)) / 2.0
    acc_ratio = abs(left["acc_mag"] - right["acc_mag"]) / acc_ref if acc_ref else 0.0
    gyro_ratio = abs(left["gyro_mag"] - right["gyro_mag"]) / gyro_ref if gyro_ref else 0.0
    ratio = max(acc_ratio, gyro_ratio)
    d = max(0.0, min(1.0, (ratio - cfg["asym_tolerance"]) / cfg["asym_span"]))
    return d, ratio, {"acc_ratio": round(acc_ratio, 3), "gyro_ratio": round(gyro_ratio, 3)}


def _weights(work_state: str) -> dict[str, float]:
    if work_state in ("walking", "stairs"):
        return {"chest": 0.25, "left_shoe": 0.275, "right_shoe": 0.275, "asymmetry": 0.2}
    if work_state == "repetitive":
        return {"chest": 0.5, "left_shoe": 0.25, "right_shoe": 0.25}
    return {"chest": 0.4, "left_shoe": 0.3, "right_shoe": 0.3}


# ---------------------------------------------------------------- 통합 판정
def evaluate(
    readings: dict[str, dict | None],
    profiles: dict[str, dict | None],
    work_state: str,
    history: list[dict],
    cfg: dict,
    disconnected: list[str] | tuple = (),
    ts: str | None = None,
) -> dict:
    """한 시점의 3센서 입력을 평가한다.

    history: 같은 입력 시리즈의 이전 평가 요약(오래된 순).
      각 항목 = {"ts", "work_state", "score", "sensor_out": [placement], "peaks": {"max_acc","still"}}
    """
    sensors = {
        pl: analyze_sensor(pl, readings.get(pl), profiles.get(pl), cfg, disconnected=pl in disconnected)
        for pl in PLACEMENTS
    }
    valid = [pl for pl in PLACEMENTS if sensors[pl]["state"] == "ok"]
    no_profile = [pl for pl in PLACEMENTS if sensors[pl]["state"] == "no_profile"]
    missing = [pl for pl in PLACEMENTS if sensors[pl]["state"] == "missing"]
    disc = [pl for pl in PLACEMENTS if sensors[pl]["state"] == "disconnected"]

    # --- 특징과 점수 (유효 특징의 가중평균 × 100)
    weights = _weights(work_state)
    feats: dict[str, dict] = {}
    for pl in PLACEMENTS:
        if sensors[pl]["state"] == "ok":
            feats[pl] = {"value": sensors[pl]["feature"], "weight": weights[pl]}
    asym_info = None
    if "asymmetry" in weights and "left_shoe" in valid and "right_shoe" in valid:
        d, ratio, info = _asymmetry(sensors["left_shoe"], sensors["right_shoe"], cfg)
        feats["asymmetry"] = {"value": round(d, 4), "weight": weights["asymmetry"], "ratio": round(ratio, 3), **info}
        asym_info = feats["asymmetry"]
    wsum = sum(f["weight"] for f in feats.values())
    score = None
    features_out = []
    if wsum > 0:
        score = round(100.0 * sum(f["weight"] * f["value"] for f in feats.values()) / wsum, 1)
        for k, f in feats.items():
            features_out.append(
                {
                    "key": k,
                    "label": FEATURE_LABEL[k],
                    "value": round(f["value"], 3),
                    "weight": f["weight"],
                    "contribution": round(100.0 * f["weight"] * f["value"] / wsum, 1),
                }
            )
    features_out.sort(key=lambda x: -x["contribution"])
    excluded = []
    if work_state not in ("walking", "stairs"):
        excluded.append("좌우 발 비교 특징은 보행·계단 이동에서만 적용됩니다(비보행 작업에 보행 기준을 적용하지 않음).")

    sensor_out = [pl for pl in valid if sensors[pl]["out"]]
    max_acc = max((sensors[pl]["acc_mag"] for pl in valid), default=None)
    still = (all(sensors[pl]["still"] for pl in valid) if valid else None)
    peaks = {"max_acc": max_acc, "still": still}

    # --- 지속성 (같은 작업 상태에서 연속된 샘플)
    n_req = int(cfg["persistence_n"])
    cur_entry = {"ts": ts, "work_state": work_state, "score": score, "sensor_out": sensor_out, "peaks": peaks}
    series = list(history) + [cur_entry]
    tail: list[dict] = []
    for e in reversed(series):
        if e.get("work_state") != work_state:
            break
        tail.append(e)
    tail.reverse()
    persisted = {pl: _run_length(tail, lambda e, p=pl: p in e.get("sensor_out", [])) for pl in PLACEMENTS}
    persisted_sensors = [pl for pl in PLACEMENTS if persisted[pl] >= n_req]
    score_run_warn = _run_length(tail, lambda e: e.get("score") is not None and e["score"] >= cfg["warning_score"])
    score_run_prio = _run_length(tail, lambda e: e.get("score") is not None and e["score"] >= cfg["priority_score"])

    # --- 레벨 결정
    level = 0
    notes: list[str] = []
    if sensor_out:
        level = 1
    if score is not None and score >= cfg["caution_score"]:
        level = max(level, 1)
    if persisted_sensors or score_run_warn >= n_req:
        level = max(level, 2)
    if score_run_prio >= n_req:
        level = max(level, 3)
    if score is not None and score >= cfg["warning_score"] and level < 2:
        notes.append(
            f"위험징후 점수가 {cfg['warning_score']}점 이상이지만 지속성 조건(연속 {n_req}회)을 아직 충족하지 않아 '주의'로 표시합니다."
        )

    # --- 긴급 의심: 충격 후 움직임 정지 (시간 순서 필요)
    emergency = None
    impact_idx = None
    for i in range(len(series) - 1, -1, -1):
        m = series[i].get("peaks", {}).get("max_acc")
        if m is not None and m >= cfg["impact_acc"]:
            impact_idx = i
            break
    impact_now = impact_idx == len(series) - 1
    if impact_idx is not None and not impact_now:
        after = series[impact_idx + 1 :]
        need = int(cfg["still_samples"])
        if len(after) >= need and all(e.get("peaks", {}).get("still") is True for e in after[-need:]):
            emergency = {
                "kind": "impact_then_still",
                "impact_ts": series[impact_idx].get("ts"),
                "impact_acc": series[impact_idx]["peaks"]["max_acc"],
                "still_samples": len(after),
                "text": (
                    f"충격 수준 가속도({series[impact_idx]['peaks']['max_acc']:.1f} m/s²) 이후 "
                    f"{len(after)}회 연속 움직임 정지 패턴이 입력되었습니다. 실제 상황을 즉시 확인해 주세요."
                ),
            }
            level = 4
    if impact_now:
        level = max(level, 1)
        notes.append(
            "충격 수준 가속도가 한 번 관측되었습니다. 단일 값만으로 사고를 확정하지 않으며, 이후 움직임 정지 여부를 함께 확인합니다."
        )

    # --- 통합 상태
    if level >= 1:
        status = LEVEL_STATUS[level]
    elif disc:
        status = "disconnected"
    elif missing or no_profile or not valid:
        status = "unknown"
    else:
        status = "normal"

    quality = "ok"
    if not valid:
        quality = "unavailable"
    elif len(valid) < 3:
        quality = "partial"

    # --- 근거 문장
    reasons: list[str] = []
    if emergency:
        reasons.append(emergency["text"])
    for pl in valid:
        for d in sensors[pl]["deviations"]:
            reasons.append(d["text"])
    for pl in persisted_sensors:
        reasons.append(f"{PLACEMENT_LABEL[pl]}에서 기준 이탈이 {persisted[pl]}회 연속 지속되었습니다(지속성 조건 {n_req}회).")
    if score_run_warn >= n_req:
        reasons.append(f"위험징후 점수 {cfg['warning_score']}점 이상이 {score_run_warn}회 연속 유지되었습니다.")
    if asym_info and asym_info["value"] > 0:
        reasons.append(
            f"좌우 안전화 움직임 크기 차이 비율이 {asym_info['ratio']:.2f}입니다(허용 {cfg['asym_tolerance']:.2f})."
        )
    for pl in disc:
        reasons.append(f"{PLACEMENT_LABEL[pl]} 센서 데이터가 수신되지 않습니다.")
    for pl in missing:
        reasons.append(f"{PLACEMENT_LABEL[pl]} 입력이 누락되어 해당 센서는 판정하지 않았습니다.")
    for pl in no_profile:
        reasons.append(f"{PLACEMENT_LABEL[pl]}에 적용할 정상 기준 프로필이 없어 판정할 수 없습니다.")
    reasons.extend(notes)

    # --- 센서별 최종 상태
    for pl in PLACEMENTS:
        s = sensors[pl]
        if s["state"] == "disconnected":
            s["status"] = "disconnected"
        elif s["state"] in ("missing", "no_profile"):
            s["status"] = "unknown"
        elif pl in persisted_sensors:
            s["status"] = "warning" if level < 3 else "priority"
        elif s["out"]:
            s["status"] = "caution"
        else:
            s["status"] = "normal"
        s["persist_count"] = persisted[pl]
        s.pop("_prof", None)

    return {
        "status": status,
        "status_label": STATUS_LABEL[status],
        "level": level,
        "score": score,
        "quality": quality,
        "analyzed_sensors": len(valid),
        "deviation_count": sum(len(sensors[pl]["deviations"]) for pl in valid),
        "sensors": sensors,
        "features": features_out,
        "excluded_features": excluded,
        "reasons": reasons,
        "persistence": {
            "required": n_req,
            "sensors": persisted,
            "score_run_warning": score_run_warn,
            "score_run_priority": score_run_prio,
            "met": bool(persisted_sensors) or score_run_warn >= n_req,
        },
        "emergency": emergency,
        "impact_now": impact_now,
        "peaks": peaks,
        "sensor_out": sensor_out,
        "missing": missing,
        "disconnected": disc,
        "no_profile": no_profile,
        "mode": "rule_based",
        "mode_label": "규칙 기반 모드",
    }


def _run_length(entries: list[dict], pred) -> int:
    """끝에서부터 pred를 연속으로 만족하는 항목 수."""
    n = 0
    for e in reversed(entries):
        if pred(e):
            n += 1
        else:
            break
    return n


MESSAGES_MANAGER = {
    "caution": "일시적인 기준 이탈이 확인되었습니다. 작업 상태를 확인해 주세요.",
    "warning": "기준 이탈이 연속 입력에서 지속되었습니다. 안전한 장소에서 작업 상태를 확인해 주세요.",
    "priority": "기준 이탈이 지속되고 있습니다. 담당 안전관리자의 우선 현장 확인이 필요합니다.",
    "emergency": "급격한 충격 후 움직임 정지 패턴이 입력되었습니다. 실제 상황을 즉시 확인해 주세요.",
    "sos": "작업자가 SOS를 요청했습니다. 기존 비상대응 절차에 따라 즉시 확인해 주세요.",
    "disconnected": "센서 데이터가 수신되지 않습니다. 마지막 수신 시각을 확인해 주세요.",
    "unknown": "필수 데이터가 누락되었거나 기준이 설정되지 않아 상태를 판정할 수 없습니다.",
}
MESSAGES_WORKER = {
    "caution": "움직임에서 일시적인 기준 이탈이 확인되었습니다. 안전한 장소에서 작업 상태를 확인해 주세요.",
    "warning": "기준 이탈이 반복되고 있습니다. 안전한 장소에서 작업을 잠시 멈추고 상태를 확인해 주세요.",
    "priority": "기준 이탈이 지속되고 있습니다. 작업을 중지하고 담당 안전관리자의 확인을 기다려 주세요.",
    "emergency": "긴급 확인이 요청되었습니다. 담당자가 현장으로 이동합니다. 가능하면 응답해 주세요.",
    "sos": "SOS가 접수되었습니다. 담당자에게 전달되었습니다. 안전한 곳에서 기다려 주세요.",
    "disconnected": "센서 연결이 끊겼습니다. 센서 착용 상태를 확인해 주세요.",
}
