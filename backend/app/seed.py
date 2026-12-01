"""데모 시드 데이터 생성.

가상 작업자 20명(4개 공종), 1인당 가상 IMU 3개, 정상 기준 프로필, 최근 24시간 이력,
시연용 경보 상태와 14일치 처리 이력을 만든다. 모든 데이터는 시뮬레이션 출처이며 실제 현장 측정값이 아니다.
이력은 실제 분석 파이프라인(services.ingest)을 거쳐 생성한다(경보를 하드코딩하지 않는다).
"""
from __future__ import annotations

import random
from datetime import timedelta

from . import core, scenarios, services
from .core import jd, now, one, rows
from .defaults import AXES, NO_PROFILE_COMBOS, PLACEMENTS, TRADES, UNITS, WORK_STATES, profile_range
from .scenarios import _base

DEMO_PASSWORD = "demo1234"
SITE_A = "site-a"
SITE_B = "site-b"

USERS = [
    ("u-manager", SITE_A, "manager", "현장소장(데모)", "site_manager", None),
    ("u-safety1", SITE_A, "safety1", "안전관리자 A", "safety_manager", None),
    ("u-safety2", SITE_A, "safety2", "안전관리자 B", "safety_manager", None),
    ("u-worker", SITE_A, "worker1", "작업자 005", "worker", "W-005"),
    ("u-admin", SITE_A, "admin", "시스템 관리자", "admin", None),
    ("u-safety-b", SITE_B, "safety_b", "B현장 안전관리자", "safety_manager", None),
]

ZONES_A = [("Z1", "A동 1층", 0, 0), ("Z2", "A동 2층", 1, 0), ("Z3", "B동 지하", 2, 0), ("Z4", "야적장", 0, 1), ("Z5", "외부 비계", 1, 1), ("Z6", "C동 설비실", 2, 1)]
ZONES_B = [("Y1", "물류센터 1구역", 0, 0), ("Y2", "물류센터 2구역", 1, 0)]
STATES_CYCLE = ["walking", "repetitive", "walking", "stairs", "rest", "repetitive", "walking", "walking"]
UNLOCATED = {"W-006", "W-013", "W-019"}
PINNED = {"W-003", "W-007", "W-009", "W-011", "W-014"}


def _profiles(c, site_id: str, skip_combos: set) -> None:
    ts = core.now_iso()
    data = []
    for trade in TRADES:
        for state in WORK_STATES:
            if (trade, state) in skip_combos:
                continue
            for pl in PLACEMENTS:
                for a in AXES:
                    lo, hi = profile_range(pl, a, state, trade)
                    data.append((site_id, pl, trade, state, a, lo, hi, UNITS[a], 1, 1, 1, "system", ts, "데모용 초기값(검증된 현장 기준 아님)"))
    c.executemany(
        "INSERT INTO sensor_threshold_profiles(site_id,placement,trade,work_state,axis,min_value,max_value,unit,version,active,is_demo,updated_by,updated_at,reason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        data,
    )


def seed(force: bool = False) -> bool:
    core.init_schema()
    with core.db() as c:
        if one(c, "SELECT id FROM sites LIMIT 1") and not force:
            return False
        for t in ("sites", "users", "zones", "workers", "sensors", "sensor_samples", "manual_sensor_entries", "sensor_threshold_profiles", "profile_versions",
                  "risk_assessments", "risk_events", "alerts", "inspections", "interventions", "locations", "learning_records", "audit_logs", "notifications", "settings"):
            c.execute(f"DELETE FROM {t}")
        c.execute("INSERT INTO sites VALUES(?,?,?)", (SITE_A, "서울 강남 복합시설 신축 현장 (시뮬레이션)", "Asia/Seoul"))
        c.execute("INSERT INTO sites VALUES(?,?,?)", (SITE_B, "부산 항만 물류센터 현장 (시뮬레이션)", "Asia/Seoul"))
        ph = core.hash_password(DEMO_PASSWORD)
        for uid, site, uname, dn, role, wid in USERS:
            c.execute("INSERT INTO users VALUES(?,?,?,?,?,?,?)", (uid, site, uname, dn, role, ph, wid))
        for zid, name, gx, gy in ZONES_A:
            c.execute("INSERT INTO zones VALUES(?,?,?,?,?)", (zid, SITE_A, name, gx, gy))
        for zid, name, gx, gy in ZONES_B:
            c.execute("INSERT INTO zones VALUES(?,?,?,?,?)", (zid, SITE_B, name, gx, gy))
        _profiles(c, SITE_A, NO_PROFILE_COMBOS)
        _profiles(c, SITE_B, set())

        def add_worker(wid, site, trade, zone, state, prof):
            c.execute(
                "INSERT INTO workers(id,site_id,alias,trade,zone_id,work_state,sim_profile) VALUES(?,?,?,?,?,?,?)",
                (wid, site, f"작업자 {wid[-3:]}", trade, zone, state, prof),
            )
            for pl, suf in zip(PLACEMENTS, "CLR"):
                c.execute("INSERT INTO sensors(id,site_id,worker_id,placement,battery,last_seen,status,source) VALUES(?,?,?,?,?,?,?,?)",
                          (f"S-{wid}-{suf}", site, wid, pl, None, None, "connected", "simulation"))

        for i in range(20):
            wid = f"W-{i + 1:03d}"
            trade = TRADES[i % 4]
            state = STATES_CYCLE[i % len(STATES_CYCLE)]
            if trade == "설비공" and state == "stairs":
                state = "walking"  # (설비공, 계단 이동)은 기준 프로필 미설정 시연용으로 W-016에만 사용
            if wid == "W-016":
                trade, state = "설비공", "stairs"  # 기준 프로필 미설정 시연
            if wid in ("W-007", "W-009", "W-011", "W-014"):
                state = "walking"
            if wid == "W-003":
                state = "repetitive"
            prof = "pinned" if wid in PINNED else ("stale" if wid == "W-019" else "normal")
            add_worker(wid, SITE_A, trade, ZONES_A[i % 6][0], state, prof)
        for i in range(3):
            add_worker(f"V-{i + 1:03d}", SITE_B, TRADES[i], ZONES_B[i % 2][0], "walking", "normal")

        # ---- 이력 백필 (실제 분석 파이프라인 통과)
        end = now()
        workers = rows(c, "SELECT * FROM workers ORDER BY id")
        offsets = []
        m = 24 * 60
        while m > 70:
            offsets.append(m)
            m -= 20
        offsets += list(range(70, 0, -2))
        for step_i, off in enumerate(offsets):
            core.set_clock(end - timedelta(minutes=off))
            for idx, w in enumerate(workers):
                if w["sim_profile"] == "stale" and off < 120:
                    continue
                state = w["work_state"]
                try:
                    services.ingest(c, w["site_id"], w["id"], _base(state, step_i + idx * 3, amp=0.22 + 0.04 * (idx % 8)), state, "simulation")
                except services.ApiError:
                    pass
        # 위치 (작업구역 등록값 기반; 일부는 위치 미확인)
        core.set_clock(end - timedelta(minutes=3))
        for w in workers:
            if w["id"] in UNLOCATED or w["site_id"] != SITE_A:
                continue
            c.execute("INSERT INTO locations(site_id,worker_id,zone_id,source,ts) VALUES(?,?,?,?,?)", (w["site_id"], w["id"], w["zone_id"], "작업구역 등록값(시뮬레이션)", core.now_iso()))

        _seed_history_alerts(c, end)

        # ---- 시연용 현재 경보 상태 (시나리오를 실제로 재생해 생성)
        safety1 = {"id": "u-safety1", "site_id": SITE_A, "display_name": "안전관리자 A", "role": "safety_manager", "username": "safety1", "worker_id": None}

        def play(wid, sid, upto, start_off, gap=1.0, run=None):
            w = one(c, "SELECT * FROM workers WHERE id=?", (wid,))
            steps = scenarios.build_steps(sid)[:upto]
            series = f"scenario:seed-{wid}"
            for i, st in enumerate(steps):
                core.set_clock(end - timedelta(minutes=start_off - i * gap))
                services.ingest(c, SITE_A, wid, st["readings"], st["state"], "scenario", series_id=series, disconnected=st.get("disconnected", []), run_id=f"seed-{wid}")

        play("W-011", "B", 6, 26)
        core.set_clock(end - timedelta(minutes=17))
        a11 = one(c, "SELECT id FROM alerts WHERE worker_id='W-011' AND status='new' ORDER BY created_at DESC LIMIT 1")
        if a11:
            services.acknowledge(c, safety1, a11["id"])
            core.set_clock(end - timedelta(minutes=15))
            services.start_inspection(c, safety1, a11["id"])
        play("W-009", "D", 6, 12)
        a9 = one(c, "SELECT id FROM alerts WHERE worker_id='W-009' AND status='new' ORDER BY created_at DESC LIMIT 1")
        if a9:
            core.set_clock(end - timedelta(minutes=5))
            services.acknowledge(c, safety1, a9["id"])
        play("W-014", "E", 6, 13)
        play("W-007", "B", 7, 9)
        play("W-003", "C", 3, 5)

        core.set_clock(None)
        services.set_setting(c, SITE_A, "data_mode", "scenario")
        services.set_setting(c, SITE_B, "data_mode", "scenario")
        c.execute("UPDATE workers SET last_seen=? WHERE sim_profile='pinned'", (core.now_iso(),))
        c.execute("UPDATE sensors SET last_seen=? WHERE status='connected' AND worker_id IN (SELECT id FROM workers WHERE sim_profile='pinned')", (core.now_iso(),))
    core.set_clock(None)
    return True


def _seed_history_alerts(c, end) -> None:
    """14일치 처리 완료 경보(시뮬레이션 시드). 통계·학습 화면용 기록이다."""
    rnd = random.Random(20261202)
    workers = [w for w in rows(c, "SELECT * FROM workers WHERE site_id=?", (SITE_A,))]
    sev_pool = ["caution"] * 9 + ["warning"] * 6 + ["priority"] * 2 + ["emergency"] + ["disconnected"] * 3
    labels = {
        "caution": ["정상 작업"] * 6 + ["위험행동"] * 3 + ["센서 오류"],
        "warning": ["위험행동"] * 4 + ["아차사고"] * 2 + ["정상 작업"] * 3 + ["센서 오류"],
        "priority": ["위험행동", "아차사고", "아차사고", "정상 작업"],
        "emergency": ["아차사고", "정상 작업", "사고"],
        "disconnected": ["센서 오류"] * 4 + ["판단 불가"],
    }
    n = 0
    users = {"u-safety1": "안전관리자 A", "u-safety2": "안전관리자 B"}
    for day in range(14, 0, -1):
        for _ in range(rnd.randint(2, 5)):
            n += 1
            w = rnd.choice(workers)
            sev = rnd.choice(sev_pool)
            created = (end - timedelta(days=day)).replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(hours=rnd.randint(0, 9), minutes=rnd.randint(0, 59))
            # 근무시간(KST 08~18)에 맞춰 UTC로 환산
            created = created - timedelta(hours=1)
            ack_m = rnd.uniform(1, 3) if sev == "emergency" else rnd.uniform(2, 14)
            done_m = ack_m + (rnd.uniform(15, 60) if sev == "emergency" else rnd.uniform(18, 150))
            label = rnd.choice(labels[sev])
            who = rnd.choice(list(users))
            aid = f"AL-{n:04d}"
            kind = "sensor_fault" if sev == "disconnected" else ("emergency" if sev == "emergency" else "risk")
            reasons = {
                "caution": ["일시적인 기준 이탈이 확인되었습니다(시뮬레이션 시드)."],
                "warning": ["기준 이탈이 연속 입력에서 지속되었습니다(시뮬레이션 시드)."],
                "priority": ["기준 이탈이 지속되었습니다(시뮬레이션 시드)."],
                "emergency": ["충격 수준 가속도 이후 움직임 정지 패턴(시뮬레이션 시드)."],
                "disconnected": ["센서 데이터가 수신되지 않았습니다(시뮬레이션 시드)."],
            }[sev]
            score = None if sev == "disconnected" else round({"caution": rnd.uniform(18, 48), "warning": rnd.uniform(40, 70), "priority": rnd.uniform(70, 92), "emergency": rnd.uniform(55, 95)}[sev], 1)
            title = f"{w['alias']} · {services.SEVERITY_KO[sev]}"
            done = created + timedelta(minutes=done_m)
            c.execute(
                "INSERT INTO alerts(id,site_id,worker_id,severity,kind,score,reasons,detail,status,assignee_id,created_at,updated_at,last_data_at,source,title,message,count,completed_at,evidence_key,is_seed) "
                "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)",
                (aid, SITE_A, w["id"], sev, kind, score, jd(reasons), jd({"seed": True, "sensors": {}}), "done", who, core.iso(created), core.iso(done), core.iso(created), "simulation", title,
                 services.engine.MESSAGES_MANAGER.get(sev, ""), rnd.randint(1, 4), core.iso(done), None),
            )
            tl = [
                ("created", "경보가 생성되었습니다.", created, None),
                ("acknowledged", f"{users[who]} 안전관리자가 경보를 접수했습니다.", created + timedelta(minutes=ack_m), who),
                ("inspecting", "현장 확인을 시작했습니다.", created + timedelta(minutes=ack_m + 2), who),
                ("inspection_saved", f"확인 결과: {label}", created + timedelta(minutes=ack_m + (done_m - ack_m) * 0.5), who),
                ("recheck", "재확인 결과: 이상 없음", created + timedelta(minutes=done_m - 3), who),
                ("completed", "경보를 완료 처리했습니다.", done, who),
            ]
            for act, note, ts, actor in tl:
                c.execute("INSERT INTO interventions(site_id,alert_id,actor_id,actor_name,action,note,ts,outcome) VALUES(?,?,?,?,?,?,?,?)",
                          (SITE_A, aid, actor, users.get(actor, "시스템"), act, note, core.iso(ts), label if act == "inspection_saved" else None))
            c.execute("INSERT INTO inspections(site_id,alert_id,reviewer_id,label,notes,action,checked_at,reviewed_at) VALUES(?,?,?,?,?,?,?,?)",
                      (SITE_A, aid, who, label, "시뮬레이션 시드 기록", "현장 확인 및 안전 조치(시드)", core.iso(done), core.iso(done)))
            lab = services.LABEL_MAP[label]
            st = rnd.choices(["approved", "pending", "rejected"], [55, 28, 17])[0]
            c.execute(
                "INSERT INTO learning_records(site_id,worker_id,trade,work_state,source,quality,label,review_status,reviewer_id,reviewed_at,ts,alert_id,summary,note) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (SITE_A, w["id"], w["trade"], w["work_state"], "simulation", "ok", lab, st, who if st != "pending" else None, core.iso(done) if st != "pending" else None, core.iso(done), aid,
                 jd({"severity": sev, "score": score, "reasons": reasons, "alert_id": aid, "field_check": label}), "시뮬레이션 시드 기록"),
            )
            c.execute("INSERT INTO risk_events(site_id,worker_id,type,onset_at,alert_at,label,review_status,alert_id) VALUES(?,?,?,?,?,?,?,?)",
                      (SITE_A, w["id"], kind, core.iso(created), core.iso(created), lab, st, aid))
    # 기준선 수집용 정상 데이터 (공종별)
    for i in range(24):
        w = workers[i % len(workers)]
        c.execute(
            "INSERT INTO learning_records(site_id,worker_id,trade,work_state,source,quality,label,review_status,reviewer_id,reviewed_at,ts,summary,note) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (SITE_A, w["id"], w["trade"], w["work_state"], "simulation", "ok", "정상", "approved", "u-safety1", core.iso(end - timedelta(days=rnd.randint(1, 10))), core.iso(end - timedelta(days=rnd.randint(1, 10))),
             jd({"note": "정상 작업 기준선 수집 구간"}), "정상 작업 기준선 수집(시뮬레이션)"),
        )
    # 앞 번호를 이어서 쓰도록 이후 경보 ID는 _next_alert_id가 최댓값+1로 계산한다.


if __name__ == "__main__":
    print("seeded" if seed(force=True) else "skipped")
