"use client";
import Link from "next/link";
import { useState } from "react";
import { MapPin, TrendingUp } from "lucide-react";
import { useData } from "@/lib/live";
import { fmt, fmtHM } from "@/lib/format";
import { AlertRows, FilterBar, WorkerTable, qs, type Filters } from "@/components/common";
import { ScoreTrend } from "@/components/charts";
import { ScenarioPanel } from "@/components/ScenarioPanel";
import { Card, Empty, ErrorBox, Metric, Notice, PageHeader, ScoreHelp, SimBadge, Spinner, StatusBadge, STATUS } from "@/components/ui";

const RANGES = [
  { v: "10m", l: "최근 10분" },
  { v: "1h", l: "최근 1시간" },
  { v: "1d", l: "최근 1일" },
];

export default function DashboardPage() {
  const [f, setF] = useState<Filters>({ trade: "", zone: "", status: "", q: "" });
  const [range, setRange] = useState("1h");
  const { data, error, loading, reload } = useData<any>(`/api/dashboard${qs(f, { range })}`);

  if (loading && !data) return <Spinner />;
  if (error && !data) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return null;
  const c = data.counts;
  const setStatus = (s: string) => setF({ ...f, status: f.status === s ? "" : s });

  return (
    <div>
      <PageHeader
        title="현장 안전 대시보드"
        desc="작업자 움직임 기반 위험징후 및 센서 상태를 모니터링합니다."
        right={
          <>
            <SimBadge text={data.data_mode === "manual" ? "수동 입력(시뮬레이션)" : "시나리오 재생(시뮬레이션)"} />
            <span className="text-xs text-muted tnum">마지막 수신 {fmt(data.last_updated)}</span>
          </>
        }
      />

      {c.emergency > 0 && (
        <Link href="/alerts" className="mb-4 flex items-center gap-3 rounded-card border border-red-900 bg-red-900 px-4 py-3 text-white">
          <StatusBadge status="emergency" label="긴급 확인 필요" size="lg" />
          <span className="text-sm font-semibold">긴급 의심/SOS 경보 {c.emergency}건이 있습니다. 실제 상황을 즉시 확인해 주세요. (사고 확정이 아닌 확인 요청입니다)</span>
        </Link>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <Metric title="전체 작업자" value={c.total} sub="등록된 가상 작업자" onClick={() => setF({ ...f, status: "" })} active={!f.status} />
        <Metric title="정상 범위" value={c.normal} status="normal" sub="안전 보증이 아님" onClick={() => setStatus("normal")} active={f.status === "normal"} />
        <Metric title="주의" value={c.caution} status="caution" sub="확인 필요" onClick={() => setStatus("caution")} active={f.status === "caution"} />
        <Metric title="사전 경고" value={c.warning + c.priority} status="warning" sub={c.priority ? `우선 확인 ${c.priority}명 포함` : "연속 이탈 지속"} onClick={() => setStatus("warning")} active={f.status === "warning"} />
        <Metric title="긴급 의심" value={c.emergency} status="emergency" sub="긴급 의심 · SOS" onClick={() => setStatus("emergency")} active={f.status === "emergency"} />
        <Metric title="판단 불가·연결 끊김" value={c.attention} status="unknown" sub="데이터 확인 필요" onClick={() => setStatus("attention")} active={f.status === "attention"} />
        <Link href="/alerts?status=open" className="card block border-l-4 border-l-brand p-4 hover:bg-slate-50">
          <div className="text-[13px] font-semibold text-muted">미처리 경보</div>
          <div className="mt-1 text-[32px] font-bold leading-none text-navy tnum">{c.open_alerts}</div>
          <div className="mt-1.5 text-xs text-muted">미접수 {c.unprocessed}건 · 경보 관리로 이동</div>
        </Link>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-3">
        <Card
          className="lg:col-span-2"
          title="위험징후 추세"
          right={
            <div className="flex gap-1" role="group" aria-label="시간 범위">
              {RANGES.map((r) => (
                <button key={r.v} className={`btn-sm rounded-lg border px-3 text-[13px] font-semibold ${range === r.v ? "border-brand bg-brand-light text-brand" : "border-line bg-white text-navy"}`} onClick={() => setRange(r.v)} aria-pressed={range === r.v}>
                  {r.l}
                </button>
              ))}
            </div>
          }
        >
          {data.trend.points.length ? <ScoreTrend points={data.trend.points} thresholds={data.trend.thresholds} /> : <Empty title="이 기간에 분석된 데이터가 없습니다." desc="시나리오를 시작하거나 수동 센서 입력으로 데이터를 만들어 주세요." />}
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
            <span>전체 작업자 점수의 평균·최고 (KST, 단위 점)</span>
            <span>경보 발생 {data.trend.markers.length}건</span>
          </div>
          <div className="mt-2 space-y-1">
            <ScoreHelp />
            <p className="text-xs text-muted">구간(40/60/80)과 연속 3회 지속 조건은 검증되지 않은 시연 설정입니다.</p>
          </div>
          {data.rising.length > 0 && (
            <div className="mt-3 border-t border-line pt-3">
              <div className="mb-1.5 flex items-center gap-1.5 text-[13px] font-semibold text-navy"><TrendingUp size={14} aria-hidden /> 최근 5분 점수가 오르는 작업자</div>
              <div className="flex flex-wrap gap-2">
                {data.rising.map((r: any) => (
                  <Link key={r.id} href={`/prevention?worker=${r.id}`} className="rounded-lg border border-line px-2.5 py-1.5 text-[12px] hover:bg-slate-50">
                    <b>{r.alias}</b> <span className="tnum text-danger">+{r.delta_5m}점</span>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </Card>

        <Card title="구역별 현황" right={<span className="text-[11px] text-muted">위치 출처: 작업구역 등록값(시뮬레이션)</span>}>
          <div className="grid grid-cols-2 gap-2">
            {data.zones.map((z: any) => (
              <div key={z.id} className="rounded-lg border border-line p-2.5">
                <div className="flex items-center justify-between text-[13px] font-semibold text-navy">
                  <span className="flex items-center gap-1"><MapPin size={13} aria-hidden />{z.name}</span>
                  <span className="tnum">{z.total}명</span>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {z.workers.map((w: any) => {
                    const s = STATUS[w.status] || STATUS.unknown;
                    const I = s.icon;
                    return (
                      <Link key={w.id} href={`/workers/${w.id}`} title={`${w.alias} · ${s.label} · 위치 갱신 ${fmtHM(w.ts)}`} className={`inline-flex items-center gap-0.5 rounded border px-1 py-0.5 text-[10px] font-semibold ${s.cls}`}>
                        <I size={10} aria-hidden />{w.id.slice(-3)}
                      </Link>
                    );
                  })}
                  {!z.workers.length && <span className="text-[11px] text-muted">위치 확인된 작업자 없음</span>}
                </div>
              </div>
            ))}
          </div>
          <div className="mt-3 rounded-lg bg-slate-50 p-2.5 text-[12px] text-muted">
            <b className="text-navy">위치 미확인 {data.unlocated.length}명</b>
            {data.unlocated.length > 0 && <>: {data.unlocated.map((u: any) => u.id).join(", ")}</>}
            <div className="mt-1">IMU만으로 절대 위치를 산출하지 않으며, 위치 데이터가 없으면 추정하지 않고 '위치 미확인'으로 표시합니다.</div>
          </div>
        </Card>
      </div>

      <FilterBar f={f} set={setF} />

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2" title={`작업자 상태 (${data.workers.length}명)`} right={<span className="text-xs text-muted">긴급·경고 우선 정렬</span>}>
          <WorkerTable workers={data.workers} />
        </Card>
        <Card title="최신 경보" right={<Link href="/alerts" className="text-[13px] font-semibold text-brand">전체 보기</Link>}>
          <AlertRows alerts={data.alerts} href />
        </Card>
      </div>

      <div className="mt-4">
        <ScenarioPanel />
      </div>
      <div className="mt-4">
        <Notice>이 웹앱은 독립적인 현장 비상대응 체계를 대체하지 않습니다. 사전 위험징후 탐지와 사고 발생 의심 감지는 별도 기능이며, 낙하물·붕괴·감전 등 움직임만으로 예측하기 어려운 위험은 범위 밖입니다.</Notice>
      </div>
    </div>
  );
}
