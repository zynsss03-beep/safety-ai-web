"use client";
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useData } from "@/lib/live";
import { Card, Empty, ErrorBox, FieldError, Metric, Notice, PageHeader, Select, SimBadge, Spinner } from "@/components/ui";

const PIE = ["#94A3B8", "#2563EB", "#D97706", "#16A34A", "#DC2626"];
const md = (d: string) => d.slice(5);

function Chart({ h = 240, label, children }: { h?: number; label: string; children: any }) {
  return (
    <div style={{ height: h }} role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%">{children}</ResponsiveContainer>
    </div>
  );
}

export default function AnalyticsPage() {
  const { me } = useAuth();
  const [days, setDays] = useState("14");
  const { data, error, loading, reload } = useData<any>(`/api/analytics?days=${days}`, { poll: 30000 });
  const [form, setForm] = useState<any>({ before_hours_per_day: "", after_hours_per_day: "", extra_hours_per_day: "", working_days: "", hourly_rate: "" });
  const [ferr, setFerr] = useState<Record<string, string>>({});
  const [fmsg, setFmsg] = useState<string | null>(null);

  if (loading && !data) return <Spinner />;
  if (error && !data) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return null;
  const c = data.cards;
  const e = data.effect;
  const canEdit = me?.role !== "site_manager";

  async function save() {
    setFerr({});
    setFmsg(null);
    try {
      await api("/api/analytics/effect-inputs", { method: "PUT", body: form });
      setFmsg("저장했습니다. 아래 추정치는 입력값 기반이며 실제 측정 기록과 구분됩니다.");
      reload();
    } catch (x: any) {
      setFerr(x.fields || {});
      setFmsg(x.message);
    }
  }
  const sevData = data.daily.map((d: any) => ({ ...d, date: md(d.date) }));
  const hasAlerts = c.alerts > 0;

  return (
    <div>
      <PageHeader title="통계" desc="경보와 현장 확인 업무를 저장된 기록에서 계산한 수치입니다." right={<><SimBadge /><div className="w-32"><Select label="기간" value={days} onChange={setDays} options={[{ value: "7", label: "최근 7일" }, { value: "14", label: "최근 14일" }, { value: "30", label: "최근 30일" }]} /></div></>} />
      <div className="mb-4"><Notice>{data.period_note}</Notice></div>

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Metric title="기간 내 경보" value={c.alerts} sub="건" />
        <Metric title="확인 완료" value={c.completed} status="normal" sub="건" />
        <Metric title="미처리 경보" value={c.open} status={c.open ? "caution" : undefined} sub="건" />
        <Metric title="평균 접수 소요" value={c.avg_ack_min ?? "-"} sub="분 (발생→접수)" />
        <Metric title="평균 처리 소요" value={c.avg_done_min ?? "-"} sub="분 (발생→완료)" />
        <Metric title="오경보 대응" value={c.false_alarm} sub="정상 작업으로 확인된 건" />
      </div>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Metric title="센서 데이터 가용률" value={c.availability === null ? "-" : `${c.availability}%`} sub="3센서 모두 수신된 분석 비율" />
        <Metric title="현재 센서 연결률" value={c.connected_now === null ? "-" : `${c.connected_now}%`} sub="연결 상태 센서 비율" />
      </div>

      {!hasAlerts ? <Card><Empty title="이 기간에 경보 기록이 없습니다." desc="시나리오를 재생하거나 수동 입력으로 경보를 만든 뒤 다시 확인해 주세요. 없는 수치를 임의로 만들지 않습니다." /></Card> : (
        <div className="mb-4 grid gap-4 lg:grid-cols-2">
          <Card title="일별 경보 추이 (심각도별)">
            <Chart label="일별 경보 건수 누적 막대 그래프">
              <BarChart data={sevData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} minTickGap={12} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="caution" name="주의" stackId="a" fill="#D97706" isAnimationActive={false} />
                <Bar dataKey="warning" name="사전 경고" stackId="a" fill="#DC2626" isAnimationActive={false} />
                <Bar dataKey="priority" name="우선 확인" stackId="a" fill="#B91C1C" isAnimationActive={false} />
                <Bar dataKey="emergency" name="긴급 의심·SOS" stackId="a" fill="#7F1D1D" isAnimationActive={false} />
                <Bar dataKey="disconnected" name="연결 끊김" stackId="a" fill="#64748B" isAnimationActive={false} />
              </BarChart>
            </Chart>
          </Card>
          <Card title="상태별 경보 비율">
            <Chart label="처리 상태별 경보 비율 원형 그래프">
              <PieChart>
                <Pie data={data.by_status} dataKey="value" nameKey="name" outerRadius={85} label={(p: any) => `${p.name} ${p.value}`} isAnimationActive={false}>
                  {data.by_status.map((_: any, i: number) => <Cell key={i} fill={PIE[i % PIE.length]} />)}
                </Pie>
                <Tooltip />
              </PieChart>
            </Chart>
          </Card>
          <Card title="공종별 경보 건수">
            <Chart label="공종별 경보 건수 막대 그래프">
              <BarChart data={data.by_trade} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="value" name="경보 건수" fill="#2563EB" isAnimationActive={false} />
              </BarChart>
            </Chart>
          </Card>
          <Card title="확인 소요시간 추이 (분)">
            <Chart label="일별 평균 접수·처리 소요시간 선 그래프">
              <LineChart data={sevData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} minTickGap={12} />
                <YAxis tick={{ fontSize: 11 }} unit="분" />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line dataKey="avg_ack_min" name="평균 접수" stroke="#2563EB" connectNulls dot={{ r: 2 }} isAnimationActive={false} />
                <Line dataKey="avg_done_min" name="평균 완료" stroke="#16A34A" connectNulls dot={{ r: 2 }} isAnimationActive={false} />
              </LineChart>
            </Chart>
          </Card>
          <Card title="센서 데이터 가용률 추이 (%)" className="lg:col-span-2">
            <Chart h={200} label="일별 센서 데이터 가용률 선 그래프">
              <LineChart data={data.availability.map((a: any) => ({ date: md(a.date), rate: a.rate }))} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} minTickGap={12} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} unit="%" />
                <Tooltip />
                <Line dataKey="rate" name="가용률" stroke="#0284C7" connectNulls dot={{ r: 2 }} isAnimationActive={false} />
              </LineChart>
            </Chart>
          </Card>
        </div>
      )}

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card title="실제 기록 (경보 처리 이력에서 계산)">
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <dt className="text-muted">평균 접수 소요</dt><dd className="tnum font-semibold">{e.measured.avg_ack_min ?? "-"} 분</dd>
            <dt className="text-muted">평균 처리 소요</dt><dd className="tnum font-semibold">{e.measured.avg_done_min ?? "-"} 분</dd>
            <dt className="text-muted">오경보 대응</dt><dd className="tnum font-semibold">{e.measured.false_alarm_handled} 건</dd>
          </dl>
          <p className="mt-2 text-xs text-muted">도입 전후 순찰·확인 소요시간 비교는 동일 조건의 실측 기록이 있어야 하며, 현재 도입 전 기록은 없습니다.</p>
        </Card>
        <Card title="업무시간 절감 추정 (추정치, 입력값 기반)">
          <p className="mb-2 text-xs text-muted">절감 추정 = (기존 점검시간 − 도입 후 점검시간 − 추가 확인·오경보 대응시간) × 적용 일수 × 인건비 단가. 사용자가 입력한 가정값이며 실제 측정값이 아닙니다.</p>
          <div className="grid grid-cols-2 gap-2">
            {([["before_hours_per_day", "기존 점검(시간/일)"], ["after_hours_per_day", "도입 후 점검(시간/일)"], ["extra_hours_per_day", "추가 확인·오경보 대응(시간/일)"], ["working_days", "적용 일수"], ["hourly_rate", "인건비 단가(원/시간)"]] as [string, string][]).map(([k, l]) => (
              <div key={k}>
                <label className="label" htmlFor={k}>{l}</label>
                <input id={k} className={`input tnum ${ferr[k] ? "input-err" : ""}`} inputMode="decimal" value={form[k]} disabled={!canEdit} onChange={(x) => setForm({ ...form, [k]: x.target.value })} />
                <FieldError msg={ferr[k]} />
              </div>
            ))}
          </div>
          {canEdit && <button className="btn-primary mt-3" onClick={save}>추정치 계산·저장</button>}
          {fmsg && <p className="mt-2 text-xs text-ink">{fmsg}</p>}
          {e.estimate ? (
            <div className="mt-3 rounded-lg border border-sky-300 bg-sky-50 p-3 text-sm">
              <b className="text-info">{e.estimate.label}</b>
              <div className="tnum mt-1">하루 {e.estimate.saved_hours_per_day}시간 · 총 {e.estimate.saved_hours_total}시간 · 약 {e.estimate.saved_cost.toLocaleString("ko-KR")}원</div>
            </div>
          ) : <p className="mt-3 text-xs text-muted">입력값이 없어 절감 추정을 만들지 않았습니다.</p>}
          <p className="mt-2 text-[11px] text-muted">인원 감축·사고 감소율은 실증 전 확정하지 않으며, 법정 배치 인원과 필수 점검은 유지됩니다.</p>
        </Card>
      </div>
      <Notice tone="warn">{data.incident_note}</Notice>
    </div>
  );
}
