"""결정론적 시연 시나리오.

난수를 쓰지 않는다. 같은 시나리오를 몇 번 실행해도 입력 순서와 값이 같다.
모든 시나리오 샘플은 시뮬레이션 출처(source='scenario')로 기록되며, 경보와 점수는
수동 입력과 동일한 분석 파이프라인(engine.evaluate)을 거쳐 산출한다.
"""
from __future__ import annotations

import math

from .defaults import AXES, PLACEMENTS, scenario_value


def _base(state: str, step: int, dev: dict | None = None, quiet: bool = False, amp: float = 0.35) -> dict:
    """기준 중심 근처의 정상 샘플. dev={placement:{axis:k}}로 특정 축만 기준에서 벗어나게 한다."""
    out = {}
    for pi, pl in enumerate(PLACEMENTS):
        vals = {}
        for ai, a in enumerate(AXES):
            k = 0.0 if quiet else amp * math.sin(1.3 * step + ai * 0.9 + pi * 1.7)
            if dev and pl in dev and a in dev[pl]:
                k = dev[pl][a]
            vals[a] = scenario_value(pl, a, state, k)
        out[pl] = vals
    return out


def _step(state, step, dev=None, label="", **extra):
    s = {"state": state, "readings": _base(state, step, dev), "label": label}
    s.update(extra)
    return s


def _scenario_a():
    return [_step("walking", i, label="정상 보행 및 반복 작업 (기준 범위 내)") for i in range(8)]


def _scenario_b():
    L = "left_shoe"
    steps = [_step("walking", i, label="정상 보행") for i in range(3)]
    drift = [
        ({L: {"ax": 1.3, "gz": 0.9}}, "왼발 움직임이 평소보다 커지기 시작"),
        ({L: {"ax": 1.7, "ay": 1.4, "gz": 1.3}}, "좌우 발 움직임 차이 증가"),
        ({L: {"ax": 2.2, "ay": 1.9, "gz": 1.8, "gx": 1.4}}, "편차 지속 증가"),
        ({L: {"ax": 2.7, "ay": 2.3, "gz": 2.3, "gx": 1.9}, "chest": {"gx": 1.3, "ax": 1.4}}, "상체 보상 움직임 함께 관측"),
        ({L: {"ax": 3.0, "ay": 2.6, "gz": 2.6, "gx": 2.2, "gy": 1.8}, "chest": {"gx": 1.7, "ax": 1.8, "gy": 1.4}, "right_shoe": {"ay": 1.4}}, "복수 센서에서 기준 이탈 지속"),
        ({L: {"ax": 3.2, "ay": 2.8, "gz": 2.8, "gx": 2.4, "gy": 2.2}, "chest": {"gx": 2.0, "ax": 2.0, "gy": 1.8, "gz": 1.5}, "right_shoe": {"ay": 1.8, "gx": 1.5}}, "기준 이탈 지속, 우선 확인 필요"),
        ({L: {"ax": 3.2, "ay": 2.8, "gz": 2.8, "gx": 2.4, "gy": 2.2}, "chest": {"gx": 2.0, "ax": 2.0, "gy": 1.8, "gz": 1.5}, "right_shoe": {"ay": 1.8, "gx": 1.5}}, "기준 이탈 지속"),
    ]
    for i, (dev, label) in enumerate(drift):
        steps.append(_step("walking", 3 + i, dev, label))
    return steps


def _scenario_c():
    C = "chest"
    vib = {C: {"ax": 1.9, "ay": 1.7, "gx": 2.1, "gy": 1.9, "gz": 2.2}}
    steps = [_step("repetitive", i, label="반복 작업 중 정상") for i in range(2)]
    steps.append(_step("repetitive", 2, vib, "진동 공구 사용 시작 (일시적 이탈)"))
    steps.append(_step("repetitive", 3, vib, "진동 공구 사용 지속 (연속 2회)"))
    steps += [_step("repetitive", 4 + i, label="공구 사용 종료, 기준 범위로 복귀") for i in range(3)]
    return steps


def _scenario_d():
    steps = [_step("walking", i, label="정상 보행") for i in range(2)]
    impact = {
        "chest": {"ax": 18.0, "ay": -22.0, "az": 58.0, "gx": 3.0, "gy": -2.0, "gz": 2.5},
        "left_shoe": {"ax": 35.0, "ay": 20.0, "az": 48.0, "gx": 6.0, "gy": -5.0, "gz": 3.0},
        "right_shoe": {"ax": 12.0, "ay": 8.0, "az": 25.0, "gx": 2.0, "gy": 1.5, "gz": 1.0},
    }
    steps.append({"state": "walking", "readings": impact, "label": "급격한 충격 수준 가속도 입력 (단일 값, 확정 불가)"})
    still = {
        "chest": {"ax": 0.05, "ay": 0.02, "az": 9.81, "gx": 0.01, "gy": 0.0, "gz": 0.01},
        "left_shoe": {"ax": 0.04, "ay": 0.03, "az": 9.8, "gx": 0.02, "gy": 0.01, "gz": 0.0},
        "right_shoe": {"ax": 0.03, "ay": 0.02, "az": 9.82, "gx": 0.0, "gy": 0.01, "gz": 0.01},
    }
    for i in range(5):
        steps.append({"state": "walking", "readings": still, "label": f"충격 후 움직임 정지 {i + 1}회째"})
    return steps


def _scenario_e():
    steps = [_step("walking", i, label="정상 보행") for i in range(2)]
    for i in range(4):
        s = _step("walking", 2 + i, label="오른쪽 안전화 센서 데이터 수신 중단")
        s["readings"]["right_shoe"] = None
        s["disconnected"] = ["right_shoe"]
        steps.append(s)
    return steps


def _scenario_f():
    steps = [_step("walking", i, label="정상 보행") for i in range(2)]
    steps.append({"state": "walking", "readings": _base("walking", 2), "label": "작업자가 화면 SOS 버튼을 누름", "sos": True})
    steps.append(_step("walking", 3, label="SOS 이후 점수는 정상이어도 긴급 경보는 유지"))
    return steps


def _scenario_g():
    steps = []
    ks = [0.2, 0.4, 0.6, 0.9, 1.4, 1.7, 2.0, 2.3, 2.6, 2.8]
    for i, k in enumerate(ks):
        dev = {"chest": {"ax": k, "ay": k * 0.9, "gx": k * 1.1, "gz": k * 0.8}} if k > 0.7 else {"chest": {"ax": k, "ay": k * 0.9}}
        steps.append(_step("repetitive", i, dev, "상체 움직임의 크기·주기 변화 누적" if k > 1.2 else "반복 작업 정상 범위 내 변화"))
    return steps


SCENARIOS = {
    "A": {"title": "A. 정상 보행 및 반복 작업", "description": "정상 기준 안의 값을 입력합니다. 정상 범위가 유지되고 경보가 생성되지 않습니다.", "expect": "정상 범위 유지, 경보 없음", "build": _scenario_a},
    "B": {"title": "B. 좌우 발 움직임 편차 증가", "description": "왼쪽 안전화 값이 점진적으로 커집니다. 주의 → 사전 경고 → 우선 확인 순으로 상태가 바뀌고 작업자·관리자에게 알림이 갑니다.", "expect": "주의 → 사전 경고 → 우선 확인", "build": _scenario_b},
    "C": {"title": "C. 진동 공구 사용", "description": "정상 작업인 진동 공구 사용으로 일시적 이탈이 생깁니다. 확인 필요(주의)로 표시되며, 관리자가 정상 작업으로 확인하면 검토 대기 데이터로 저장됩니다.", "expect": "주의 (일시적), 지속성 미충족", "build": _scenario_c},
    "D": {"title": "D. 충격 후 움직임 정지", "description": "충격 수준 값 입력 후 움직임 정지가 이어지면 긴급 의심 경보가 발생합니다. 사고 확정이 아니라 즉시 확인 요청입니다.", "expect": "긴급 의심 경보", "build": _scenario_d},
    "E": {"title": "E. 센서 연결 끊김", "description": "오른쪽 안전화 데이터가 수신되지 않습니다. 정상으로 표시하지 않고 연결 끊김 장애 경보를 만듭니다.", "expect": "연결 끊김, 장애 경보", "build": _scenario_e},
    "F": {"title": "F. 작업자 SOS", "description": "화면 SOS 버튼을 누릅니다. 위험 점수와 무관한 별도 긴급 경보가 생성됩니다.", "expect": "SOS 긴급 경보", "build": _scenario_f},
    "G": {"title": "G. 반복 작업 상체 변화 누적", "description": "반복 작업 중 상체 움직임의 크기가 누적 변화합니다. 확인 요청이 발생하며 피로나 질병을 진단하지 않습니다.", "expect": "주의 → 사전 경고", "build": _scenario_g},
}


def list_scenarios() -> list[dict]:
    out = []
    for sid, s in SCENARIOS.items():
        steps = s["build"]()
        out.append({"id": sid, "title": s["title"], "description": s["description"], "expect": s["expect"], "steps": len(steps), "source": "시뮬레이션 데이터"})
    return out


def build_steps(sid: str) -> list[dict]:
    return SCENARIOS[sid]["build"]()
