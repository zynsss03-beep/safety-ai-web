"""설정, 시간, 인증, 실시간 이벤트, DB 연결을 모은 기반 모듈."""
from __future__ import annotations

import base64
import contextlib
import hashlib
import hmac
import json
import os
import queue
import sqlite3
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path

KST = timezone(timedelta(hours=9))  # Asia/Seoul (서머타임 없음)
BASE_DIR = Path(__file__).resolve().parent.parent

def _load_dotenv() -> None:
    """backend/.env 파일이 있으면 읽어 환경 변수로 설정한다(이미 설정된 값은 유지)."""
    p = BASE_DIR / ".env"
    if not p.exists():
        return
    for line in p.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip())


_load_dotenv()
APP_SECRET = os.getenv("APP_SECRET", "dev-only-change-me")
TOKEN_TTL_SEC = int(os.getenv("TOKEN_TTL_SEC", str(8 * 3600)))
CORS_ORIGINS = [o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",") if o.strip()]
SIM_ENABLED = os.getenv("SIM_ENABLED", "1") == "1"

_db_path = os.getenv("DATABASE_PATH", str(BASE_DIR / "data" / "safety.db"))
_lock = threading.RLock()


# ------------------------------------------------------------------ 시간 (UTC 저장, KST 표시)
_clock_override: datetime | None = None


def now() -> datetime:
    return _clock_override or datetime.now(timezone.utc)


def set_clock(dt: datetime | None) -> None:
    global _clock_override
    _clock_override = dt


def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.") + f"{dt.microsecond // 1000:03d}Z"


def now_iso() -> str:
    return iso(now())


def parse_iso(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def kst_date(s: str) -> str:
    return parse_iso(s).astimezone(KST).strftime("%Y-%m-%d")


# ------------------------------------------------------------------ DB
SCHEMA = """
CREATE TABLE IF NOT EXISTS sites(id TEXT PRIMARY KEY, name TEXT NOT NULL, timezone TEXT NOT NULL DEFAULT 'Asia/Seoul');
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id), username TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL, role TEXT NOT NULL, password_hash TEXT NOT NULL, worker_id TEXT);
CREATE TABLE IF NOT EXISTS zones(id TEXT PRIMARY KEY, site_id TEXT NOT NULL, name TEXT NOT NULL, gx INTEGER NOT NULL, gy INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS workers(id TEXT PRIMARY KEY, site_id TEXT NOT NULL, alias TEXT NOT NULL, trade TEXT NOT NULL, zone_id TEXT,
  work_state TEXT NOT NULL, sim_profile TEXT NOT NULL DEFAULT 'normal', status TEXT NOT NULL DEFAULT 'unknown', score REAL,
  reasons TEXT NOT NULL DEFAULT '[]', data_source TEXT NOT NULL DEFAULT 'simulation', last_seen TEXT, last_assessment_at TEXT,
  quality TEXT NOT NULL DEFAULT 'unavailable', assignee_id TEXT, sensor_states TEXT NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS sensors(id TEXT PRIMARY KEY, site_id TEXT NOT NULL, worker_id TEXT NOT NULL, placement TEXT NOT NULL,
  battery INTEGER, last_seen TEXT, status TEXT NOT NULL DEFAULT 'connected', source TEXT NOT NULL DEFAULT 'simulation');
CREATE TABLE IF NOT EXISTS sensor_samples(id INTEGER PRIMARY KEY AUTOINCREMENT, site_id TEXT NOT NULL, sensor_id TEXT NOT NULL, worker_id TEXT NOT NULL,
  ts TEXT NOT NULL, sequence INTEGER, ax REAL, ay REAL, az REAL, gx REAL, gy REAL, gz REAL, quality TEXT NOT NULL DEFAULT 'ok',
  source TEXT NOT NULL, placement TEXT NOT NULL, batch_id TEXT);
CREATE INDEX IF NOT EXISTS ix_samples_worker_ts ON sensor_samples(worker_id, ts);
CREATE TABLE IF NOT EXISTS manual_sensor_entries(id INTEGER PRIMARY KEY AUTOINCREMENT, site_id TEXT NOT NULL, batch_id TEXT NOT NULL,
  worker_id TEXT NOT NULL, sensor_id TEXT, placement TEXT NOT NULL, source_mode TEXT NOT NULL, ts TEXT NOT NULL, work_state TEXT NOT NULL,
  ax REAL, ay REAL, az REAL, gx REAL, gy REAL, gz REAL, input_quality TEXT NOT NULL, entered_by TEXT, profile_version INTEGER,
  status TEXT, deleted_at TEXT);
CREATE TABLE IF NOT EXISTS sensor_threshold_profiles(id INTEGER PRIMARY KEY AUTOINCREMENT, site_id TEXT NOT NULL, placement TEXT NOT NULL,
  trade TEXT NOT NULL, work_state TEXT NOT NULL, axis TEXT NOT NULL, min_value REAL NOT NULL, max_value REAL NOT NULL, unit TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1, is_demo INTEGER NOT NULL DEFAULT 1, updated_by TEXT, updated_at TEXT, reason TEXT);
CREATE INDEX IF NOT EXISTS ix_prof_lookup ON sensor_threshold_profiles(site_id, trade, work_state, placement, active);
CREATE TABLE IF NOT EXISTS profile_versions(id INTEGER PRIMARY KEY AUTOINCREMENT, site_id TEXT NOT NULL, profile_id INTEGER NOT NULL,
  version INTEGER NOT NULL, old_min REAL, old_max REAL, new_min REAL, new_max REAL, reason TEXT, actor_id TEXT, ts TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS baselines(id INTEGER PRIMARY KEY AUTOINCREMENT, site_id TEXT NOT NULL, worker_id TEXT, trade TEXT, work_state TEXT,
  model_version TEXT, status TEXT);
CREATE TABLE IF NOT EXISTS feature_windows(id INTEGER PRIMARY KEY AUTOINCREMENT, site_id TEXT NOT NULL, worker_id TEXT, start_at TEXT, end_at TEXT,
  features TEXT, quality TEXT);
CREATE TABLE IF NOT EXISTS risk_assessments(id INTEGER PRIMARY KEY AUTOINCREMENT, site_id TEXT NOT NULL, worker_id TEXT NOT NULL, ts TEXT NOT NULL,
  score REAL, status TEXT NOT NULL, reasons TEXT NOT NULL DEFAULT '[]', features TEXT NOT NULL DEFAULT '[]', quality TEXT NOT NULL,
  model_version TEXT NOT NULL DEFAULT 'rule-based', source TEXT NOT NULL, series_id TEXT NOT NULL, work_state TEXT NOT NULL,
  sensor_out TEXT NOT NULL DEFAULT '[]', peaks TEXT NOT NULL DEFAULT '{}', detail TEXT NOT NULL DEFAULT '{}', batch_id TEXT);
CREATE INDEX IF NOT EXISTS ix_risk_worker_ts ON risk_assessments(worker_id, ts);
CREATE INDEX IF NOT EXISTS ix_risk_site_ts ON risk_assessments(site_id, ts);
CREATE TABLE IF NOT EXISTS risk_events(id INTEGER PRIMARY KEY AUTOINCREMENT, site_id TEXT NOT NULL, worker_id TEXT NOT NULL, type TEXT NOT NULL,
  onset_at TEXT, alert_at TEXT, incident_at TEXT, evidence_ref TEXT, label TEXT, review_status TEXT NOT NULL DEFAULT 'pending', alert_id TEXT);
CREATE TABLE IF NOT EXISTS alerts(id TEXT PRIMARY KEY, site_id TEXT NOT NULL, worker_id TEXT NOT NULL, severity TEXT NOT NULL, kind TEXT NOT NULL,
  score REAL, reasons TEXT NOT NULL DEFAULT '[]', detail TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'new', assignee_id TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_data_at TEXT, source TEXT NOT NULL, model_version TEXT NOT NULL DEFAULT 'rule-based',
  title TEXT NOT NULL, message TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 1, completed_at TEXT, renotified INTEGER NOT NULL DEFAULT 0,
  evidence_key TEXT, is_seed INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS ix_alerts_site ON alerts(site_id, status, created_at);
CREATE TABLE IF NOT EXISTS inspections(id INTEGER PRIMARY KEY AUTOINCREMENT, site_id TEXT NOT NULL, alert_id TEXT NOT NULL, reviewer_id TEXT,
  label TEXT NOT NULL, notes TEXT, action TEXT, checked_at TEXT NOT NULL, reviewed_at TEXT, photo_name TEXT);
CREATE TABLE IF NOT EXISTS interventions(id INTEGER PRIMARY KEY AUTOINCREMENT, site_id TEXT NOT NULL, alert_id TEXT NOT NULL, actor_id TEXT,
  actor_name TEXT, action TEXT NOT NULL, note TEXT, ts TEXT NOT NULL, outcome TEXT);
CREATE INDEX IF NOT EXISTS ix_interv_alert ON interventions(alert_id, ts);
CREATE TABLE IF NOT EXISTS locations(id INTEGER PRIMARY KEY AUTOINCREMENT, site_id TEXT NOT NULL, worker_id TEXT NOT NULL, zone_id TEXT, source TEXT NOT NULL, ts TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS model_versions(id INTEGER PRIMARY KEY AUTOINCREMENT, site_id TEXT NOT NULL, dataset_version TEXT, metrics TEXT, threshold_config TEXT, status TEXT);
CREATE TABLE IF NOT EXISTS learning_records(id INTEGER PRIMARY KEY AUTOINCREMENT, site_id TEXT NOT NULL, worker_id TEXT NOT NULL, trade TEXT NOT NULL,
  work_state TEXT NOT NULL, source TEXT NOT NULL, quality TEXT NOT NULL, label TEXT NOT NULL, review_status TEXT NOT NULL DEFAULT 'pending',
  reviewer_id TEXT, reviewed_at TEXT, ts TEXT NOT NULL, alert_id TEXT, summary TEXT NOT NULL DEFAULT '{}', note TEXT);
CREATE TABLE IF NOT EXISTS audit_logs(id INTEGER PRIMARY KEY AUTOINCREMENT, site_id TEXT, actor_id TEXT, actor_name TEXT, action TEXT NOT NULL,
  entity TEXT, entity_id TEXT, ts TEXT NOT NULL, detail TEXT);
CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY AUTOINCREMENT, site_id TEXT NOT NULL, alert_id TEXT, worker_id TEXT,
  audience TEXT NOT NULL, channel TEXT NOT NULL DEFAULT 'web', severity TEXT, message TEXT NOT NULL, created_at TEXT NOT NULL,
  delivered INTEGER NOT NULL DEFAULT 0, acknowledged_at TEXT, kind TEXT NOT NULL DEFAULT 'alert');
CREATE TABLE IF NOT EXISTS settings(site_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(site_id, key));
"""


def set_db_path(path: str) -> None:
    global _db_path
    _db_path = path


def get_db_path() -> str:
    return _db_path


@contextlib.contextmanager
def db():
    """직렬화된 단일 쓰기 연결. 예외가 나면 롤백한다."""
    with _lock:
        Path(_db_path).parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(_db_path, timeout=30, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=OFF")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()


def init_schema() -> None:
    with db() as c:
        c.executescript(SCHEMA)


def rows(c, sql: str, args=()) -> list[dict]:
    return [dict(r) for r in c.execute(sql, args).fetchall()]


def one(c, sql: str, args=()) -> dict | None:
    r = c.execute(sql, args).fetchone()
    return dict(r) if r else None


def jl(s, default=None):
    if s is None or s == "":
        return default
    try:
        return json.loads(s)
    except Exception:
        return default


def jd(v) -> str:
    return json.dumps(v, ensure_ascii=False, separators=(",", ":"))


# ------------------------------------------------------------------ 인증 (표준 라이브러리만 사용)
def hash_password(password: str, salt: bytes | None = None) -> str:
    salt = salt or os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 120_000)
    return f"pbkdf2${base64.b64encode(salt).decode()}${base64.b64encode(dk).decode()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        _, salt_b64, dk_b64 = stored.split("$")
        salt = base64.b64decode(salt_b64)
        dk = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 120_000)
        return hmac.compare_digest(dk, base64.b64decode(dk_b64))
    except Exception:
        return False


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def _unb64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def make_token(user_id: str) -> str:
    payload = _b64(json.dumps({"uid": user_id, "exp": int(now().timestamp()) + TOKEN_TTL_SEC}).encode())
    sig = _b64(hmac.new(APP_SECRET.encode(), payload.encode(), hashlib.sha256).digest())
    return f"{payload}.{sig}"


def read_token(token: str) -> str | None:
    try:
        payload, sig = token.split(".")
        good = _b64(hmac.new(APP_SECRET.encode(), payload.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(sig, good):
            return None
        data = json.loads(_unb64(payload))
        if data["exp"] < int(now().timestamp()):
            return None
        return data["uid"]
    except Exception:
        return None


# ------------------------------------------------------------------ 실시간 이벤트 (SSE용 인프로세스 pub/sub)
class Hub:
    def __init__(self):
        self._subs: list[tuple[queue.Queue, dict]] = []
        self._lk = threading.Lock()

    def subscribe(self, site_id: str, role: str, worker_id: str | None):
        q: queue.Queue = queue.Queue(maxsize=500)
        meta = {"site_id": site_id, "role": role, "worker_id": worker_id}
        with self._lk:
            self._subs.append((q, meta))
        return q, meta

    def unsubscribe(self, q) -> None:
        with self._lk:
            self._subs = [(x, m) for x, m in self._subs if x is not q]

    def has_listener(self, site_id: str, role: str | None = None, worker_id: str | None = None) -> bool:
        with self._lk:
            for _, m in self._subs:
                if m["site_id"] != site_id:
                    continue
                if role and m["role"] != role:
                    continue
                if worker_id and m["worker_id"] != worker_id:
                    continue
                return True
        return False

    def publish(self, site_id: str, etype: str, payload: dict) -> None:
        evt = {"type": etype, "ts": now_iso(), **payload}
        with self._lk:
            targets = list(self._subs)
        for q, m in targets:
            if m["site_id"] != site_id:
                continue
            # 작업자는 본인 관련 이벤트만 수신
            if m["role"] == "worker" and payload.get("worker_id") != m["worker_id"]:
                continue
            try:
                q.put_nowait(evt)
            except queue.Full:
                pass


hub = Hub()
