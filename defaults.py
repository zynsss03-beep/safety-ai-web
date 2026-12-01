"""데모용 기본값 (검증된 현장 기준이 아닙니다).

센서 위치별·작업 상태별·공종별 정상 기준 프로필의 초기값과 경보 설정 기본값을 정의한다.
모든 수치는 시연용 초기값이며, 실제 현장 실증에서 기준선 수집 후 교체해야 한다.
"""
from __future__ import annotations

PLACEMENTS = ("chest", "left_shoe", "right_shoe")
PLACEMENT_LABEL = {
    "chest": "작업복 상체",
    "left_shoe": "왼쪽 안전화",
    "right_shoe": "오른쪽 안전화",
}
AXES = ("ax", "ay", "az", "gx", "gy", "gz")
ACC_AXES = ("ax", "ay", "az")
GYRO_AXES = ("gx", "gy", "gz")
UNITS = {"ax": "m/s²", "ay": "m/s²", "az": "m/s²", "gx": "rad/s", "gy": "rad/s", "gz": "rad/s"}

TRADES = ("철근공", "형틀목공", "비계공", "설비공")
WORK_STATES = ("walking", "stairs", "repetitive", "rest")
WORK_STATE_LABEL = {
    "walking": "보행",
    "stairs": "계단 이동",
    "repetitive": "반복 작업",
    "rest": "휴식",
}

CENTER = {
    p: {"ax": 0.0, "ay": 0.0, "az": 9.8, "gx": 0.0, "gy": 0.0, "gz": 0.0} for p in PLACEMENTS
}
BASE_HALF = {
    "chest": {"ax": 2.5, "ay": 2.5, "az": 2.5, "gx": 0.8, "gy": 0.8, "gz": 0.6},
    "left_shoe": {"ax": 6.0, "ay": 5.0, "az": 7.0, "gx": 3.0, "gy": 3.5, "gz": 2.0},
    "right_shoe": {"ax": 6.0, "ay": 5.0, "az": 7.0, "gx": 3.0, "gy": 3.5, "gz": 2.0},
}
# 작업 상태별 범위 배율 (placement 종류: chest / shoe)
STATE_SCALE = {
    "walking": {"chest": 1.0, "shoe": 1.0},
    "stairs": {"chest": 1.25, "shoe": 1.25},
    "repetitive": {"chest": 1.1, "shoe": 0.5},
    "rest": {"chest": 0.35, "shoe": 0.35},
}
TRADE_FACTOR = {"철근공": 1.0, "형틀목공": 1.1, "비계공": 1.15, "설비공": 0.9}
HALF_FLOOR = {"acc": 0.5, "gyro": 0.08}

# 기준 프로필을 일부러 만들지 않는 조합 (기준 미설정 → 판단 불가 시연)
NO_PROFILE_COMBOS = {("설비공", "stairs")}

DEFAULT_SETTINGS = {
    # 상태별 점수 구간과 지속성 조건 (검증되지 않은 시연 설정)
    "thresholds": {
        "caution_score": 40,
        "warning_score": 60,
        "priority_score": 80,
        "persistence_n": 3,
        "axis_norm": 0.6,
        "asym_tolerance": 0.15,
        "asym_span": 0.6,
        "impact_acc": 49.0,
        "still_samples": 3,
        "still_acc_tol": 1.5,
        "still_gyro_max": 0.3,
        "series_window_sec": 600,
    },
    "stale_after_sec": 900,
    "data_mode": "scenario",  # manual | scenario | hardware(비활성)
    "retention_days": 30,
    "escalate_after_sec": 60,
    "recipients": {
        "primary": "안전관리자",
        "backup": "현장소장",
    },
    "effect_inputs": None,
}


def half_width(placement: str, axis: str, state: str, trade: str) -> float:
    kind = "chest" if placement == "chest" else "shoe"
    h = BASE_HALF[placement][axis] * STATE_SCALE[state][kind] * TRADE_FACTOR[trade]
    floor = HALF_FLOOR["acc"] if axis in ACC_AXES else HALF_FLOOR["gyro"]
    return round(max(h, floor), 3)


def profile_range(placement: str, axis: str, state: str, trade: str) -> tuple[float, float]:
    c = CENTER[placement][axis]
    h = half_width(placement, axis, state, trade)
    return round(c - h, 3), round(c + h, 3)


def default_half(placement: str, axis: str, state: str) -> float:
    """시나리오 생성에 쓰는 공종 배율 1.0 기준 반폭."""
    return half_width(placement, axis, state, "철근공")


def scenario_value(placement: str, axis: str, state: str, k: float) -> float:
    """기준 중심 + k × 반폭. k가 클수록 기준에서 멀어진다."""
    return round(CENTER[placement][axis] + k * default_half(placement, axis, state), 3)
