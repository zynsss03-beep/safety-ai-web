"""백엔드 핵심 동작 테스트 (표준 라이브러리 unittest, FastAPI 없이 서비스 계층을 직접 검증).

실행: python -m unittest discover -s tests -v   (backend 폴더에서)
"""
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

_tmp = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".test_data")
os.makedirs(_tmp, exist_ok=True)
if os.path.exists(os.path.join(_tmp, "test.db")):
    os.remove(os.path.join(_tmp, "test.db"))
os.environ["DATABASE_PATH"] = os.path.join(_tmp, "test.db")

from app import core, reports, scenarios, seed, services, simulator  # noqa: E402
from app.defaults import AXES, PLACEMENTS, scenario_value  # noqa: E402
from app.services import ApiError  # noqa: E402


def user(c, username):
    return services._public_user(core.one(c, "SELECT * FROM users WHERE username=?", (username,)))


def normal(state="walking", step=0):
    return scenarios._base(state, step)


def with_dev(state, dev, step=0):
    return scenarios._base(state, step, dev)


def reset_worker(c, wid):
    c.execute("DELETE FROM risk_assessments WHERE worker_id=? AND series_id LIKE 'manual:%'", (wid,))
    c.execute("UPDATE alerts SET status='done' WHERE worker_id=? AND status!='done'", (wid,))


class BackendTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        seed.seed(force=True)

    # ---------------------------------------------------------------- 입력 검증 (C-03)
    def test_validation_errors_are_field_level(self):
        with core.db() as c:
            bad = normal()
            bad["chest"]["ax"] = "abc"
            bad["left_shoe"]["gz"] = ""
            bad["right_shoe"]["az"] = 999
            with self.assertRaises(ApiError) as cm:
                services.ingest(c, "site-a", "W-001", bad, "walking", "manual")
            self.assertEqual(cm.exception.status, 422)
            f = cm.exception.fields
            self.assertIn("chest.ax", f)
            self.assertIn("left_shoe.gz", f)
            self.assertIn("right_shoe.az", f)

    def test_all_blank_rejected(self):
        with core.db() as c:
            with self.assertRaises(ApiError) as cm:
                services.ingest(c, "site-a", "W-001", {}, "walking", "manual")
            self.assertEqual(cm.exception.status, 422)

    # ---------------------------------------------------------------- 정상/주의/경고 (G-03)
    def test_normal_input_no_alert(self):
        with core.db() as c:
            reset_worker(c, "W-001")
            before = core.one(c, "SELECT COUNT(*) n FROM alerts WHERE worker_id='W-001'")["n"]
            for i in range(6):
                r = services.ingest(c, "site-a", "W-001", normal("walking", i), "walking", "manual")
                self.assertEqual(r["assessment"]["status"], "normal")
            after = core.one(c, "SELECT COUNT(*) n FROM alerts WHERE worker_id='W-001'")["n"]
            self.assertEqual(before, after)

    def test_single_axis_deviation_caution_with_evidence(self):
        with core.db() as c:
            reset_worker(c, "W-017")
            r = services.ingest(c, "site-a", "W-017", with_dev("walking", {"left_shoe": {"ax": 2.0}}), "walking", "manual")
            a = r["assessment"]
            self.assertEqual(a["status"], "caution")
            dev = a["sensors"]["left_shoe"]["deviations"]
            self.assertEqual([d["axis"] for d in dev], ["ax"])
            self.assertEqual(dev[0]["direction"], "high")
            self.assertEqual(a["sensors"]["right_shoe"]["status"], "normal")
            self.assertEqual(r["alerts"][0]["severity"], "caution")
            self.assertEqual(a["persistence"]["met"], False)

    def test_repeated_deviation_becomes_warning(self):
        with core.db() as c:
            reset_worker(c, "W-017")
            dev = {"left_shoe": {"ax": 2.0, "gz": 1.6}}
            st = []
            for i in range(3):
                st.append(services.ingest(c, "site-a", "W-017", with_dev("walking", dev, i), "walking", "manual")["assessment"]["status"])
            self.assertEqual(st, ["caution", "caution", "warning"])
            # 경보는 같은 사건으로 묶이고 심각도만 올라간다
            n = core.one(c, "SELECT COUNT(*) n FROM alerts WHERE worker_id='W-017' AND status!='done'")["n"]
            self.assertEqual(n, 1)

    def test_multi_sensor_evidence(self):
        with core.db() as c:
            reset_worker(c, "W-001")
            r = services.ingest(c, "site-a", "W-001", with_dev("walking", {"chest": {"gx": 2.0}, "right_shoe": {"ay": 2.5}}), "walking", "manual")
            s = r["assessment"]["sensors"]
            self.assertEqual(s["chest"]["status"], "caution")
            self.assertEqual(s["right_shoe"]["status"], "caution")
            self.assertEqual(s["left_shoe"]["status"], "normal")
            self.assertEqual(r["assessment"]["summary"]["deviation_count"], 2)

    # ---------------------------------------------------------------- 판단 불가 (D-04)
    def test_missing_sensor_is_unknown_not_normal(self):
        with core.db() as c:
            reset_worker(c, "W-001")
            raw = normal()
            raw["right_shoe"] = {}
            r = services.ingest(c, "site-a", "W-001", raw, "walking", "manual")
            self.assertEqual(r["assessment"]["status"], "unknown")
            self.assertEqual(r["assessment"]["sensors"]["right_shoe"]["status"], "unknown")

    def test_no_profile_is_unknown(self):
        with core.db() as c:
            reset_worker(c, "W-016")
            r = services.ingest(c, "site-a", "W-016", normal("stairs"), "stairs", "manual")
            self.assertEqual(r["assessment"]["status"], "unknown")
            self.assertTrue(any("기준 프로필" in x for x in r["assessment"]["reasons"]))

    # ---------------------------------------------------------------- 긴급 의심/SOS/연결 끊김 (D-03)
    def test_impact_then_still_emergency_but_single_impact_is_not(self):
        with core.db() as c:
            wid = "W-001"
            reset_worker(c, wid)
            steps = scenarios.build_steps("D")
            statuses = []
            for st in steps:
                r = services.ingest(c, "site-a", wid, st["readings"], st["state"], "manual")
                statuses.append(r["assessment"]["status"])
            self.assertNotEqual(statuses[2], "emergency")  # 충격 한 번만으로는 확정하지 않는다
            self.assertEqual(statuses[-1], "emergency")
            em = core.rows(c, "SELECT * FROM alerts WHERE worker_id=? AND severity='emergency' AND status!='done'", (wid,))
            self.assertEqual(len(em), 1)  # 위험징후 경보가 긴급으로 승격되어 중복 없음

    def test_sos_is_separate_emergency(self):
        with core.db() as c:
            reset_worker(c, "W-002")
            out = services.create_sos(c, user(c, "safety1"), "W-002")
            a = services.get_alert(c, user(c, "safety1"), out["alert"]["id"])
            self.assertEqual(a["kind"], "sos")
            self.assertEqual(a["severity"], "emergency")
            self.assertIsNone(a["score"])
            out2 = services.create_sos(c, user(c, "safety1"), "W-002")
            self.assertNotEqual(out["alert"]["id"], out2["alert"]["id"])  # 신규 긴급 신호는 묶지 않는다

    def test_disconnected_scenario(self):
        with core.db() as c:
            reset_worker(c, "W-017")
            last = None
            for st in scenarios.build_steps("E"):
                last = services.ingest(c, "site-a", "W-017", st["readings"], st["state"], "manual", disconnected=st.get("disconnected", []))
            self.assertEqual(last["assessment"]["status"], "disconnected")
            w = services.get_worker(c, user(c, "safety1"), "W-017")
            self.assertEqual(w["status"], "disconnected")
            self.assertTrue(any(a["kind"] == "sensor_fault" for a in w["recent_alerts"]))

    # ---------------------------------------------------------------- 기준 프로필 (C-04/05)
    def test_profile_update_versioning_and_validation(self):
        with core.db() as c:
            safety = user(c, "safety1")
            reset_worker(c, "W-001")
            before = services.ingest(c, "site-a", "W-001", with_dev("walking", {"chest": {"ax": 1.3}}), "walking", "manual")
            v_old = before["assessment"]["sensors"]["chest"]["profile_version"]
            old_detail = core.one(c, "SELECT detail FROM risk_assessments WHERE worker_id='W-001' AND batch_id=?", (before["batch_id"],))["detail"]
            p = core.one(c, "SELECT * FROM sensor_threshold_profiles WHERE site_id='site-a' AND trade='철근공' AND work_state='walking' AND placement='chest' AND axis='ax'")
            with self.assertRaises(ApiError):
                reports.update_profile(c, safety, p["id"], 3.0, 1.0, "잘못된 범위")
            with self.assertRaises(ApiError):
                reports.update_profile(c, safety, p["id"], -5, 5, "")
            with self.assertRaises(ApiError) as cm:
                reports.update_profile(c, user(c, "worker1"), p["id"], -5, 5, "권한 없음")
            self.assertEqual(cm.exception.status, 403)
            with self.assertRaises(ApiError):
                reports.update_profile(c, user(c, "manager"), p["id"], -5, 5, "현장소장은 변경 불가")
            new = reports.update_profile(c, safety, p["id"], -5.0, 5.0, "현장 실측 반영(테스트)")
            self.assertEqual(new["version"], v_old + 1)
            reset_worker(c, "W-001")
            after = services.ingest(c, "site-a", "W-001", with_dev("walking", {"chest": {"ax": 1.3}}), "walking", "manual")
            self.assertEqual(after["assessment"]["sensors"]["chest"]["profile_version"], v_old + 1)
            self.assertEqual(after["assessment"]["status"], "normal")  # 넓힌 기준 안에 들어옴
            # 과거 기록은 당시 기준 버전을 보존
            self.assertIn(f'"profile_version":{v_old}', old_detail)
            hist = reports.profile_history(c, safety, p["id"])
            self.assertEqual(hist[0]["reason"], "현장 실측 반영(테스트)")

    # ---------------------------------------------------------------- 경보 처리 흐름 (G-04)
    def test_alert_workflow_and_worker_response_does_not_close(self):
        with core.db() as c:
            safety, worker = user(c, "safety1"), user(c, "worker1")
            reset_worker(c, "W-005")
            out = services.create_sos(c, worker, "W-005")  # 작업자 본인 SOS
            aid = out["alert"]["id"]
            services.worker_response(c, worker, "W-005", "ack")
            self.assertEqual(services.get_alert(c, safety, aid)["status"], "new")
            with self.assertRaises(ApiError) as cm:
                services.acknowledge(c, worker, aid)
            self.assertEqual(cm.exception.status, 403)
            with self.assertRaises(ApiError):
                services.complete(c, safety, aid)  # 접수 전 완료 불가
            services.acknowledge(c, safety, aid)
            with self.assertRaises(ApiError):
                services.save_inspection(c, safety, aid, "정상 작업", "", "조치")  # 현장 확인 시작 전
            services.start_inspection(c, safety, aid)
            with self.assertRaises(ApiError) as cm:
                services.save_inspection(c, safety, aid, "", "", "")
            self.assertIn("label", cm.exception.fields)
            services.save_inspection(c, safety, aid, "아차사고", "미끄러짐 후 자력 회복", "작업 중지 후 바닥 정리")
            with self.assertRaises(ApiError) as cm:
                services.complete(c, safety, aid)  # 재확인 없이 완료 불가
            self.assertEqual(cm.exception.code, "recheck_required")
            services.recheck(c, safety, aid, "resolved", "안전조치 확인")
            done = services.complete(c, safety, aid)
            self.assertEqual(done["status"], "done")
            actions = [t["action"] for t in done["timeline"]]
            for k in ("created", "acknowledged", "inspecting", "inspection_saved", "recheck", "completed", "worker_response"):
                self.assertIn(k, actions)
            # 확인 결과는 학습 검토 대기 데이터로만 남는다 (자동 승인 없음)
            rec = core.one(c, "SELECT * FROM learning_records WHERE alert_id=?", (aid,))
            self.assertEqual(rec["review_status"], "pending")
            self.assertEqual(rec["label"], "아차사고")

    def test_emergency_status_persists_after_score_recovers(self):
        with core.db() as c:
            safety = user(c, "safety1")
            reset_worker(c, "W-002")
            services.create_sos(c, safety, "W-002")
            services.ingest(c, "site-a", "W-002", normal("repetitive"), "repetitive", "manual")
            w = services.get_worker(c, safety, "W-002")
            self.assertEqual(w["status"], "emergency")  # 점수가 정상이어도 관리자 조치 전까지 유지

    # ---------------------------------------------------------------- 권한 / 현장 격리 (G-05)
    def test_site_isolation_and_roles(self):
        with core.db() as c:
            b = user(c, "safety_b")
            ws = services.list_workers(c, b)
            self.assertTrue(ws and all(w["id"].startswith("V-") for w in ws))
            with self.assertRaises(ApiError) as cm:
                services.get_worker(c, b, "W-001")
            self.assertEqual(cm.exception.status, 404)
            with self.assertRaises(ApiError):
                services.get_alert(c, b, "AL-0056")
            self.assertEqual(services.list_alerts(c, b), [])
            with self.assertRaises(ApiError):
                services.ingest(c, "site-b", "W-001", normal(), "walking", "manual")  # 타 현장 작업자 입력 차단
            profs = reports.list_profiles(c, b)
            self.assertTrue(all(p["site_id"] == "site-b" for p in profs))
            # 작업자는 본인 정보만
            w = user(c, "worker1")
            self.assertEqual([x["id"] for x in services.list_workers(c, w)], ["W-005"])
            with self.assertRaises(ApiError) as cm:
                services.get_worker(c, w, "W-001")
            self.assertEqual(cm.exception.status, 403)
            with self.assertRaises(ApiError):
                reports.dashboard(c, w)

    # ---------------------------------------------------------------- 중복 요청 / 설정
    def test_duplicate_request_and_threshold_settings(self):
        with core.db() as c:
            safety = user(c, "safety1")
            reset_worker(c, "W-001")
            r1 = services.ingest(c, "site-a", "W-001", normal(), "walking", "manual", batch_id="req-1")
            r2 = services.ingest(c, "site-a", "W-001", normal(), "walking", "manual", batch_id="req-1")
            self.assertFalse(r1["duplicate"])
            self.assertTrue(r2["duplicate"])
            self.assertEqual(core.one(c, "SELECT COUNT(*) n FROM risk_assessments WHERE batch_id='req-1'")["n"], 1)
            with self.assertRaises(ApiError):
                reports.update_settings(c, safety, {"thresholds": {"caution_score": 70, "warning_score": 60, "priority_score": 80}})
            with self.assertRaises(ApiError):
                reports.update_settings(c, safety, {"data_mode": "hardware"})

    # ---------------------------------------------------------------- 결정론 시나리오 (G-01)
    def test_scenarios_are_deterministic(self):
        def run(wid, sid):
            out = []
            with core.db() as c:
                reset_worker(c, wid)
                for i, st in enumerate(scenarios.build_steps(sid)):
                    r = services.ingest(c, "site-a", wid, st["readings"], st["state"], "scenario", series_id=f"scenario:t-{wid}-{sid}-{id(out)}", disconnected=st.get("disconnected", []))
                    out.append((r["assessment"]["status"], r["assessment"]["score"]))
            return out

        for sid in "ABCDEG":
            self.assertEqual(run("W-001", sid), run("W-017", sid), sid)  # 같은 공종·같은 입력 → 같은 결과
        b = [s for s, _ in run("W-001", "B")]
        self.assertIn("caution", b)
        self.assertIn("warning", b)
        self.assertLess(b.index("caution"), b.index("warning"))
        self.assertTrue(all(s == "normal" for s, _ in run("W-001", "A")))
        c_ = [s for s, _ in run("W-001", "C")]
        self.assertNotIn("warning", c_)  # 진동 공구: 일시적 이탈은 지속성 미충족

    def test_scenario_run_and_reset_removes_unacknowledged_only(self):
        with core.db() as c:
            safety = user(c, "safety1")
            reset_worker(c, "W-001")
            st = simulator.start(c, safety, "B", "W-001", 0.3)
            self.assertEqual(st["state"], "running")
            with self.assertRaises(ApiError):
                simulator.start(c, safety, "A", "W-002")  # 진행 중에는 다시 시작 불가
            for _ in range(st["total"]):
                simulator.step_once(c, "site-a")
            self.assertEqual(simulator.get_state("site-a")["state"], "finished")
            alerts = [a for a in services.list_alerts(c, safety, worker_id="W-001", status="open")]
            self.assertTrue(alerts)
            res = simulator.reset(c, safety)
            self.assertEqual(res["state"], "idle")
            self.assertGreaterEqual(res["removed_alerts"], 1)
            with self.assertRaises(ApiError):
                simulator.start(c, user(c, "worker1"), "A", "W-001")  # 권한 없음

    # ---------------------------------------------------------------- 통계 / 학습
    def test_analytics_from_records_and_no_incident_metrics(self):
        with core.db() as c:
            a = reports.analytics(c, user(c, "manager"))
            self.assertGreater(a["cards"]["alerts"], 10)
            self.assertIsNotNone(a["cards"]["avg_done_min"])
            self.assertIsNone(a["incident_metrics"])
            self.assertIsNone(a["effect"]["estimate"])  # 입력값이 없으면 절감 추정을 만들지 않는다
            ls = reports.learning_status(c, user(c, "safety1"))
            self.assertEqual(ls["model"]["mode"], "rule_based")
            self.assertEqual(ls["hardware_records"], 0)

    def test_learning_review(self):
        with core.db() as c:
            safety = user(c, "safety1")
            pend = reports.learning_records(c, safety, review_status="pending")
            self.assertTrue(pend)
            r = reports.review_record(c, safety, pend[0]["id"], "approve", "관측된 위험징후", "검토 완료")
            self.assertEqual(r["review_status"], "approved")
            self.assertEqual(r["reviewer_id"], "u-safety1")
            with self.assertRaises(ApiError):
                reports.review_record(c, user(c, "manager"), pend[1]["id"], "approve", None)


if __name__ == "__main__":
    unittest.main(verbosity=2)
