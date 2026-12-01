# 건설현장 웨어러블 AI 예방형 안전관리 웹앱 (공모전 MVP)

작업복 상체 + 좌우 안전화에 부착한 IMU 3개(6축)의 값을 **수동 입력 또는 시나리오 재생**으로 받아, 센서 위치·공종·작업 상태별 정상 기준과 비교하고, 위험징후 판정 → 경보 → 현장 확인·조치 → 재확인 → 학습 데이터 검토까지 이어서 시연하는 웹앱입니다.

- 프론트엔드: Next.js 14 (App Router) + TypeScript + Tailwind CSS + Recharts
- 백엔드: Python FastAPI (인증·권한·분석·경보·SSE 실시간 이벤트)
- 데이터베이스: SQLite 파일(설치 불필요). 스키마는 요구사항 문서의 테이블 구성을 따릅니다. PostgreSQL 전환은 `app/core.py`의 연결 부분만 교체하면 되지만 이번 MVP에는 포함하지 않았습니다.
- **실제 센서, 외부 API 키 없이 로컬에서 실행됩니다.** 모든 센서 데이터는 `수동 입력(시뮬레이션)` 또는 `시뮬레이션 데이터`로 표시됩니다.

> 위험징후 점수는 사고 발생 확률이 아니라 관측된 입력이 정상 기준에서 벗어난 정도(0~100)입니다. 정상 표시는 안전을 보증하지 않으며, 이 웹앱은 법정 안전관리나 현장 비상대응 체계를 대체하지 않습니다. 모든 임계값·정상 기준은 검증되지 않은 시연용 초기값입니다. 현재 판정은 **규칙 기반**이며 학습 모델은 없습니다.

## 폴더 구조

```
safety-ai-web/
├─ backend/
│  ├─ app/
│  │  ├─ defaults.py    공종·작업 상태별 정상 기준(데모 초기값), 설정 기본값
│  │  ├─ engine.py      규칙 기반 분석 엔진(순수 함수): 검증·기준 비교·점수·지속성·긴급 의심
│  │  ├─ scenarios.py   결정론적 시나리오 A~G (난수 없음)
│  │  ├─ core.py        설정·시간(UTC 저장/KST 표시)·SQLite 스키마·토큰·SSE 허브
│  │  ├─ services.py    입력 분석 파이프라인, 경보 생성/중복 묶기, 처리 흐름, 권한, 작업자 응답/SOS
│  │  ├─ reports.py     대시보드·예방·신호·학습·통계·기준 프로필·설정 조회/변경
│  │  ├─ simulator.py   시나리오 재생 + 시뮬레이션 공급기(백그라운드 스레드)
│  │  ├─ seed.py        가상 작업자 20명·센서 60개·기준 프로필·24시간 이력·14일 처리 이력
│  │  └─ main.py        FastAPI 라우트 / SSE
│  ├─ tests/test_backend.py   표준 unittest 20개
│  └─ requirements.txt
├─ frontend/
│  ├─ app/                 login, (app)/dashboard·prevention·workers·workers/[id]·manual-input·alerts·learning·analytics·settings·my
│  ├─ components/          ui(상태 배지 등), Shell(내비게이션), charts, ScenarioPanel 등
│  └─ lib/                 api, auth, live(SSE+자동 갱신), format(KST)
├─ docker-compose.yml
└─ README.md
```

## 실행 방법

### 1) 백엔드 (터미널 1)

```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate    macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

처음 실행하면 `backend/data/safety.db`가 만들어지고 데모 데이터가 자동으로 채워집니다(약 5초). 데이터를 처음 상태로 되돌리려면 서버를 끄고 `python -m app.seed`를 실행하세요(기존 데이터 삭제).
환경 변수는 `backend/.env`(`.env.example` 참고)로 지정할 수 있습니다.

### 2) 프론트엔드 (터미널 2)

```bash
cd frontend
npm install
cp .env.example .env.local     # Windows: copy .env.example .env.local
npm run dev
```

브라우저에서 http://localhost:3000 을 엽니다. 백엔드 주소를 바꿨다면 `.env.local`의 `NEXT_PUBLIC_API_BASE`를 수정하세요.

### Docker로 한 번에

```bash
docker compose up --build
```

http://localhost:3000 (프론트엔드), http://localhost:8000/docs (API 문서). 배포 시 `APP_SECRET`을 반드시 바꾸고 TLS(HTTPS)를 적용하세요.

## GitHub Pages 데모 (서버 없이 공유)

GitHub Pages는 정적 호스팅이라 FastAPI 서버를 돌릴 수 없습니다. 그래서 데모 빌드(`NEXT_PUBLIC_DEMO=1`)에서는 **같은 FastAPI 백엔드 코드를 브라우저 안(웹 워커 + Pyodide/WebAssembly)에서 그대로 실행**합니다. 로그인·경보 처리·시나리오 재생·수동 입력이 모두 동작하고, 서버나 DB 설치가 필요 없습니다.

- 최초 접속 시 Python 런타임과 FastAPI를 내려받고 가상 데이터를 만드느라 10~40초 걸립니다(오른쪽 아래에 진행 상황이 표시됩니다).
- 데이터는 브라우저 메모리에만 있으며 **새로고침하면 처음 상태로 돌아갑니다.** 방문자끼리 데이터가 공유되지 않습니다.
- 첫 로딩 시 jsDelivr(Pyodide)와 PyPI(FastAPI)에서 파일을 내려받으므로 인터넷 연결이 필요합니다.
- 배포: `main` 브랜치에 push 하면 `.github/workflows/pages.yml`이 자동으로 빌드·배포합니다. 저장소 Settings → Pages → Source를 **GitHub Actions**로 설정하세요.
- 로컬에서 데모 빌드 확인: `cd frontend && npm install && NEXT_PUBLIC_DEMO=1 npm run build:demo` 후 `out/` 폴더를 정적 서버로 열기(basePath가 필요하면 `NEXT_PUBLIC_BASE_PATH=/저장소이름`).
- 변경 요약: `frontend/lib/demo.ts`·`frontend/public/demo/worker.js`·`frontend/public/demo/bridge.py`(브라우저 안 백엔드 연결), `next.config.js`(`output: "export"`), `workers/[id]/layout.tsx`(정적 경로 생성). 일반 실행(`npm run dev`, Docker)은 기존과 동일하게 FastAPI 서버를 사용합니다.

## 데모 계정 (비밀번호 모두 `demo1234`)

| 아이디 | 역할 | 할 수 있는 일 |
|---|---|---|
| `safety1` | 안전관리자 A | 경보 접수·확인·조치, 수동 센서 입력, 기준 변경, 라벨 검토, 시나리오 제어 |
| `manager` | 현장소장 | 현황·통계·경보 열람 (경보 처리·기준 변경 불가, 서버에서 403) |
| `worker1` | 작업자 005 | 본인 상태·확인 요청 응답·SOS (다른 작업자 조회 불가) |
| `admin` | 시스템 관리자 | 기준·설정·감사로그 (경보 처리 불가) |
| `safety_b` | B현장 안전관리자 | **다른 현장** 계정: A현장 데이터가 보이지 않음을 확인 |

## 5분 시연 순서

1. `safety1`로 로그인 → **대시보드**: 요약 카드, 위험징후 추세, 구역 현황(위치 미확인 표시), 미처리 경보(미접수 3건·진행 중 2건)를 확인합니다.
2. 대시보드 아래 **시나리오 재생**에서 `B. 좌우 발 움직임 편차 증가`, 작업자 `작업자 001`, 속도 `보통`으로 시작 → 정상 → **주의 → 사전 경고 → 우선 확인**으로 바뀌고 토스트 알림이 뜹니다(헤더의 `소리 켜기`를 누르면 소리도 납니다).
3. **경보 관리**에서 새 경보 선택 → `경보 접수` → `현장 확인 시작` → 확인 결과·조치 입력 후 `조치 내용 저장` → `재확인 기록 저장`(이상 없음) → `완료 처리`. 재확인 없이 완료하면 서버가 거부합니다.
4. **학습 관리**: 방금 확인한 결과가 `검토 대기` 데이터로 쌓입니다. 승인·반려하세요(미확인 경보는 정상 라벨로 자동 편입되지 않음).
5. 작업자 상세 → **수동 센서 입력**: `예시 시나리오 불러오기`에서 `충격 후 움직임 정지`를 고르고 `다음 샘플 추가`를 반복 → 충격 1회로는 확정하지 않고, 정지가 이어지면 `긴급 의심`. `센서 1개 입력 누락`은 `판단 불가`로 표시됩니다.
6. **설정 > 정상 기준 프로필**: 값을 바꾸면 새 버전이 저장되고, 기존 경보에는 당시 기준 버전이 남습니다. `설비공 / 계단 이동`은 일부러 기준을 만들지 않아 `기준값 미설정 → 판단 불가`를 시연할 수 있습니다.
7. `worker1`로 로그인 → **내 화면**: 응답 버튼을 눌러도 관리자 경보는 종료되지 않고, `SOS`는 점수와 무관한 별도 긴급 경보를 만듭니다.

시나리오 목록: A 정상 / B 좌우 편차 증가 / C 진동 공구 / D 충격 후 정지 / E 센서 연결 끊김 / F SOS / G 반복 작업 상체 변화. 같은 시나리오는 몇 번을 실행해도 같은 입력 순서와 결과가 나옵니다(`초기화`는 이 실행이 만든 **미접수** 경보만 정리).

## 판정 규칙 요약

- 센서별 6축 값을 `공종 × 작업 상태 × 센서 위치` 정상 범위(최소·최대)와 비교합니다. 기준 이탈 변수·입력값·기준값·이탈 정도·기준 버전을 근거로 표시합니다.
- 점수 = 유효 특징(센서별 이탈 정도, 보행 시 좌우 발 차이)의 가중평균 × 100. 비보행 작업에는 좌우 발 특징을 적용하지 않습니다.
- 구간(데모): 40 미만 정상 범위 / 40~59 주의 / 60~79 사전 경고 / 80 이상 우선 확인. 기준 이탈이 **연속 3회** 지속되거나 60점 이상이 연속 3회면 사전 경고(예시 규칙), 80점 이상이 연속 3회면 우선 확인. 한 번의 이탈은 `주의`입니다.
- 긴급 의심: 충격 수준 가속도 **이후** 움직임 정지가 연속 확인될 때만(시간 순서 필요). SOS는 점수와 별개의 긴급 경로.
- 입력 누락·기준 미설정·오래된 데이터·연결 끊김은 절대 정상으로 표시하지 않고 `판단 불가`/`연결 끊김`으로 처리합니다. 경고·긴급 경보는 점수가 내려가거나 작업자가 응답해도 관리자 확인·조치가 끝날 때까지 유지됩니다.

## 테스트

```bash
cd backend
python -m unittest discover -s tests -v
```

표준 라이브러리만으로 실행되며 20개 테스트가 입력 검증, 정상 시 경보 없음, 단일 이탈 주의, 연속 이탈 경고, 복수 센서 근거, 입력 누락·기준 미설정 판단 불가, 충격 후 정지·SOS·연결 끊김, 기준 변경 버전 보존, 경보 처리 상태 전이, 작업자 응답으로 종료되지 않음, 현장 격리·역할 권한, 중복 요청, 시나리오 결정론·초기화, 통계·학습 검토를 확인합니다.

## API 요약 (`/docs`에서 확인)

`POST /api/auth/login` · `GET /api/me` · `GET /api/live`(SSE) · `GET /api/dashboard` · `GET /api/workers` · `GET /api/workers/:id` · `GET /api/workers/:id/signals` · `GET /api/workers/:id/risk-trend` · `POST /api/manual-sensor-entries` · `GET|PUT /api/sensor-threshold-profiles` · `GET /api/alerts` · `POST /api/alerts/:id/acknowledge|inspections|recheck|complete` · `PATCH /api/alerts/:id` · `GET /api/risk-events` · `POST /api/risk-events/:id/interventions` · `GET /api/analytics` · `GET /api/learning/status` · `/api/scenarios/*` · `POST /api/workers/:id/sos|response|check-request`

## 백업과 복구

- 백업: 서버를 멈추고 `backend/data/safety.db`를 복사하거나, 실행 중에는 `sqlite3 backend/data/safety.db ".backup backup.db"`를 사용합니다(Docker는 `safety-data` 볼륨).
- 복구: 서버를 멈추고 백업 파일을 `backend/data/safety.db`로 되돌린 뒤 다시 시작합니다.

## 구현 범위와 알려진 한계 (정직하게)

구현됨(P0): 로그인·역할, 서버 권한 검사, 현장 데이터 격리, 대시보드, 예방 모니터링, 작업자 목록·상세(3센서 그래프, 기준 범위, 이탈 구간), 수동 센서 입력(검증·예시·연속 입력·이력·삭제), 정상 기준 프로필(조회·수정·버전·이력·복사), 규칙 기반 분석, 경보 생성/중복 묶기/승격, 경보 처리 흐름, 작업자 응답·SOS, 미접수 재알림, 학습 데이터 검토, 통계, 설정, 시나리오 재생, 감사로그, SSE 실시간 갱신.

이번 MVP에서 아직 하지 않았거나 제한이 있는 부분:

- 실제 BLE 센서, 게이트웨이 수신(`POST /api/sensor-batches`는 501), 위치 시스템, 모바일 푸시, 학습 모델·모델 롤백은 P1/P2 범위입니다.
- 데이터베이스는 SQLite입니다(문서의 PostgreSQL 아님). 요구사항의 `baselines`, `feature_windows`, `model_versions` 테이블은 만들어 두었지만 P1 전까지 사용하지 않습니다.
- 사진 첨부는 파일명만 기록하고 파일은 저장하지 않습니다.
- 오래된 데이터·판단 불가 상태는 화면에 표시하지만 별도 장애 경보로 만들지는 않습니다(연결 끊김만 장애 경보 생성).
- 경보 표시 지연 2초 목표는 **측정하지 않았습니다**(SSE로 즉시 갱신되도록 구성했을 뿐 성능을 보장하지 않습니다). 실제 측정은 G-07 항목으로 남아 있습니다.
- 프론트엔드는 이 문서 작성 환경에서 `npm install`/빌드를 실행하지 못했습니다(TypeScript 문법·식별자 검사만 수행). 처음 실행할 때 `npm run typecheck` / `npm run build`로 확인해 주세요.
- 접근성(키보드·대비)은 구조적으로 반영했지만 별도의 보조기기 테스트는 하지 않았습니다.
