"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { ClipboardEdit, Cpu, Battery } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useData } from "@/lib/live";
import { ago, ACC_AXES, GYRO_AXES, PLACEMENTS, PLACEMENT_LABEL, fmt, num } from "@/lib/format";
import { AlertRows } from "@/components/common";
import { SignalChart } from "@/components/charts";
import { Card, Empty, ErrorBox, Notice, PageHeader, ScoreBar, ScoreHelp, SimBadge, Spinner, StatusBadge, STATUS } from "@/components/ui";

const RANGES = [
  { v: 10, l: "10분" },
  { v: 60, l: "1시간" },
  { v: 360, l: "6시간" },
];

export default function WorkerDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const w = useData<any>(`/api/workers/${id}`);
  const [pl, setPl] = useState<string>("left_shoe");
  const [group, setGroup] = useState<"acc" | "gyro">("acc");
  const [minutes, setMinutes] = useState(60);
  const sig = useData<any>(`/api/workers/${id}/signals?minutes=${minutes}`);

  if (w.loading && !w.data) return <Spinner />;
  if (w.error && !w.data) return <ErrorBox error={w.error} onRetry={w.reload} />;
  const d = w.data;
  if (!d) return null;
  const la = d.latest_assessment;
  const chart = sig.data?.placements?.[pl];
  const axes = group === "acc" ? ACC_AXES : GYRO_AXES;

  return (
    <div>
      <PageHeader
        title={`${d.alias} (${d.id})`}
        desc={`${d.trade} · ${d.work_state_label} · 담당 구역 ${d.zone_name}`}
        right={
          <>
            <SimBadge text={d.data_source_label} />
            {can("manual.write") && (
              <Link href={`/workers/${d.id}/manual-input`} className="btn-primary">
                <ClipboardEdit size={16} aria-hidden /> 수동 센서 입력
              </Link>
            )}
          </>
        }
      />

      <Card className="mb-4">
        <div className="flex flex-wrap items-center gap-4">
          <StatusBadge status={d.status} size="lg" />
          <div className="text-sm"><span className="text-muted">위험징후 점수</span> <span className="ml-2 inline-block align-middle"><ScoreBar score={d.status === "unknown" || d.status === "disconnected" ? null : d.score} /></span></div>
          <div className="text-sm text-muted">최종 수신 <b className={d.stale ? "text-danger" : "text-navy"}>{ago(d.last_seen)}</b> <span className="tnum">({fmt(d.last_seen)})</span></div>
          <div className="text-sm text-muted">위치 <b className="text-navy">{d.location ? `${d.location.zone_name} (${fmt(d.location.ts)})` : "위치 미확인"}</b></div>
        </div>
        {d.status_note && <div className="mt-3"><Notice tone={d.stale ? "warn" : "info"}>{d.status_note}</Notice></div>}
        <div className="mt-3"><ScoreHelp /></div>
      </Card>

      <div className="mb-4 grid gap-3 md:grid-cols-3">
        {d.sensors.map((s: any) => {
          const ps = d.profile_status?.[s.placement];
          return (
            <button key={s.id} type="button" onClick={() => setPl(s.placement)} className={`card border-l-4 p-4 text-left ${(STATUS[s.status] || STATUS.unknown).bar} ${pl === s.placement ? "ring-2 ring-brand" : "hover:bg-slate-50"}`} aria-pressed={pl === s.placement}>
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-navy">{s.label}</div>
                <StatusBadge status={s.status} size="sm" />
              </div>
              <div className="mt-2 grid grid-cols-2 gap-y-1 text-[12px] text-muted">
                <span className="flex items-center gap-1"><Cpu size={12} aria-hidden />센서 ID</span><span className="tnum text-ink">{s.id}</span>
                <span className="flex items-center gap-1"><Battery size={12} aria-hidden />배터리</span><span className="text-ink">{s.battery ?? "실제 장치 연동 시 표시"}</span>
                <span>마지막 수신</span><span className="tnum text-ink">{ago(s.last_seen)}</span>
                <span>데이터 출처</span><span className="text-ink">{s.source_label}</span>
                <span>정상 기준</span><span className={ps?.configured ? "text-ink" : "font-semibold text-danger"}>{ps?.configured ? `프로필 v${ps.version} (데모 초기값)` : "기준값 미설정"}</span>
              </div>
            </button>
          );
        })}
      </div>

      <Card title="센서 신호" className="mb-4" right={<span className="text-[12px] text-muted">단위: 가속도 m/s², 각속도 rad/s · 기준 범위: {d.trade} / {d.work_state_label}</span>}>
        <div className="mb-3 flex flex-wrap gap-2">
          <div className="flex gap-1" role="tablist" aria-label="센서 위치">
            {PLACEMENTS.map((p) => (
              <button key={p} role="tab" aria-selected={pl === p} className={`btn-sm rounded-lg border px-3 text-[13px] font-semibold ${pl === p ? "border-brand bg-brand-light text-brand" : "border-line bg-white text-navy"}`} onClick={() => setPl(p)}>{PLACEMENT_LABEL[p]}</button>
            ))}
          </div>
          <div className="flex gap-1" role="group" aria-label="축 선택">
            <button className={`btn-sm rounded-lg border px-3 text-[13px] font-semibold ${group === "acc" ? "border-brand bg-brand-light text-brand" : "border-line bg-white text-navy"}`} onClick={() => setGroup("acc")} aria-pressed={group === "acc"}>가속도(ax, ay, az)</button>
            <button className={`btn-sm rounded-lg border px-3 text-[13px] font-semibold ${group === "gyro" ? "border-brand bg-brand-light text-brand" : "border-line bg-white text-navy"}`} onClick={() => setGroup("gyro")} aria-pressed={group === "gyro"}>각속도(gx, gy, gz)</button>
          </div>
          <div className="flex gap-1" role="group" aria-label="시간 범위">
            {RANGES.map((r) => (
              <button key={r.v} className={`btn-sm rounded-lg border px-3 text-[13px] font-semibold ${minutes === r.v ? "border-brand bg-brand-light text-brand" : "border-line bg-white text-navy"}`} onClick={() => setMinutes(r.v)} aria-pressed={minutes === r.v}>{r.l}</button>
            ))}
          </div>
        </div>
        {sig.loading && !sig.data ? <Spinner /> : sig.error && !sig.data ? <ErrorBox error={sig.error} onRetry={sig.reload} /> : chart && chart.points.length ? (
          <>
            <SignalChart points={chart.points} axes={axes} band={chart.band} />
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
              <span>{PLACEMENT_LABEL[pl]} · 최근 {RANGES.find((r) => r.v === minutes)?.l} · 샘플 {chart.points.length}개</span>
              <span>출처 {chart.sources.join(", ") || "-"}</span>
              <span>{chart.band ? `정상 기준 v${chart.profile_version} (점선, 데모 초기값)` : "정상 기준 미설정: 기준 범위를 표시할 수 없습니다."}</span>
            </div>
            <p className="mt-1 text-xs text-muted">{sig.data.sampling_note} 적색 점은 정상 기준을 벗어난 샘플입니다.</p>
          </>
        ) : (
          <Empty title="이 기간에 수신된 신호가 없습니다." desc="시간 범위를 넓히거나 수동 센서 입력·시나리오 재생으로 데이터를 만들어 주세요. 데이터가 없는 상태를 정상으로 표시하지 않습니다." />
        )}
      </Card>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card title="분석 근거" right={la && <span className="text-xs text-muted tnum">분석 {fmt(la.ts)} · {la.source_label}</span>}>
          {!la ? <Empty title="아직 분석된 입력이 없습니다." /> : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <StatusBadge status={la.status} />
                <span>분석 센서 {la.analyzed_sensors}/3</span>
                <span>이탈 변수 {la.deviation_count}개</span>
                <span className="rounded border border-line bg-slate-50 px-2 py-0.5 text-xs font-semibold">규칙 기반 모드</span>
              </div>
              {la.reasons.length > 0 ? (
                <ul className="list-disc space-y-1 pl-5 text-[13px]">{la.reasons.map((r: string, i: number) => <li key={i}>{r}</li>)}</ul>
              ) : <p className="text-sm text-muted">기준 이탈 근거가 없습니다. 정상 범위 표시는 안전을 보증하지 않습니다.</p>}
              {la.features.length > 0 && (
                <div>
                  <div className="mb-1 text-[13px] font-semibold text-navy">점수 기여 특징</div>
                  {la.features.map((f: any) => (
                    <div key={f.key} className="mb-1 flex items-center gap-2 text-[12px]">
                      <span className="w-40 shrink-0">{f.label}</span>
                      <div className="h-2 flex-1 overflow-hidden rounded bg-slate-200"><div className="h-full bg-brand" style={{ width: `${Math.min(100, f.contribution * 2)}%` }} /></div>
                      <span className="w-14 text-right tnum">{f.contribution}점</span>
                    </div>
                  ))}
                </div>
              )}
              {la.persistence && <p className="text-[12px] text-muted">지속성 조건: 연속 {la.persistence.required}회 · 충족 {la.persistence.met ? "예" : "아니오"} (시연용 설정)</p>}
            </div>
          )}
        </Card>

        <Card title="센서별 이탈 변수 · 입력값 · 정상 기준">
          {!la ? <Empty /> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[480px]">
                <thead><tr>{["센서", "판정", "변수", "입력값", "정상 기준", "이탈 정도", "기준 버전"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
                <tbody>
                  {PLACEMENTS.flatMap((p) => {
                    const s = la.sensors?.[p];
                    if (!s) return [];
                    if (!s.deviations?.length) return [<tr key={p}><td className="td">{PLACEMENT_LABEL[p]}</td><td className="td"><StatusBadge status={s.status} size="sm" /></td><td className="td text-muted" colSpan={4}>{s.status === "normal" ? "이탈 변수 없음" : "판정 불가 또는 연결 끊김"}</td><td className="td tnum">{s.profile_version ? `v${s.profile_version}` : "-"}</td></tr>];
                    return s.deviations.map((v: any, i: number) => (
                      <tr key={p + v.axis}>
                        <td className="td">{i === 0 ? PLACEMENT_LABEL[p] : ""}</td>
                        <td className="td">{i === 0 && <StatusBadge status={s.status} size="sm" />}</td>
                        <td className="td font-semibold">{v.axis}</td>
                        <td className="td tnum">{num(v.value, 2)} {v.unit}</td>
                        <td className="td tnum">{num(v.min, 2)}~{num(v.max, 2)}</td>
                        <td className="td tnum text-danger">{v.direction === "high" ? "상한 +" : "하한 −"}{num(v.excess, 2)}</td>
                        <td className="td tnum">v{s.profile_version}</td>
                      </tr>
                    ));
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="mt-3"><Notice>모델 상태: {d.model.label} · {d.model.status}. {d.model.note}</Notice></div>
        </Card>
      </div>

      <Card title="최근 경보 및 확인 이력" right={<Link href="/alerts" className="text-[13px] font-semibold text-brand">경보 관리</Link>}>
        <AlertRows alerts={d.recent_alerts} href />
      </Card>
    </div>
  );
}
