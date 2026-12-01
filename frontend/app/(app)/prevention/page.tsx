"use client";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowDownRight, ArrowRight, ArrowUpRight, BellRing } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useData } from "@/lib/live";
import { ago, fmt, num } from "@/lib/format";
import { FilterBar, qs, type Filters } from "@/components/common";
import { ScoreTrend } from "@/components/charts";
import { Card, Empty, ErrorBox, Notice, PageHeader, ScoreBar, ScoreHelp, SimBadge, Spinner, StatusBadge, STATUS } from "@/components/ui";

function Delta({ label, v }: { label: string; v: number | null | undefined }) {
  const Icon = v === null || v === undefined ? ArrowRight : v > 1 ? ArrowUpRight : v < -1 ? ArrowDownRight : ArrowRight;
  const cls = v === null || v === undefined ? "text-muted" : v > 1 ? "text-danger" : v < -1 ? "text-ok" : "text-muted";
  return (
    <span className={`inline-flex items-center gap-0.5 text-[11px] font-semibold tnum ${cls}`} title={`${label} 전 대비 변화`}>
      {label}
      <Icon size={11} aria-hidden />
      {v === null || v === undefined ? "-" : `${v > 0 ? "+" : ""}${v}`}
    </span>
  );
}

const WORKER_MSG: Record<string, string> = {
  caution: "움직임에서 일시적인 기준 이탈이 확인되었습니다. 안전한 장소에서 작업 상태를 확인해 주세요.",
  warning: "기준 이탈이 반복되고 있습니다. 안전한 장소에서 작업을 잠시 멈추고 상태를 확인해 주세요.",
  priority: "기준 이탈이 지속되고 있습니다. 작업을 중지하고 담당 안전관리자의 확인을 기다려 주세요.",
  emergency: "긴급 확인이 요청되었습니다. 담당자가 현장으로 이동합니다. 가능하면 응답해 주세요.",
};

function Inner() {
  const sp = useSearchParams();
  const router = useRouter();
  const { can } = useAuth();
  const [f, setF] = useState<Filters>({ trade: "", zone: "", status: "", q: "", work_state: "" });
  const list = useData<any[]>(`/api/prevention/workers${qs(f)}`, { poll: 10000 });
  const [sel, setSel] = useState<string>(sp.get("worker") || "");
  useEffect(() => {
    if (!sel && list.data?.length) setSel(list.data[0].id);
  }, [list.data, sel]);
  const trend = useData<any>(sel ? `/api/workers/${sel}/risk-trend?minutes=30` : null, { poll: 10000 });
  const [msg, setMsg] = useState<{ t: string; tone: "info" | "danger" } | null>(null);
  useEffect(() => setMsg(null), [sel]);

  const cur = list.data?.find((w) => w.id === sel);
  const la = trend.data?.latest;

  async function post(path: string, body?: any) {
    try {
      const r = await api<any>(path, { method: "POST", body: body ?? {} });
      setMsg({ t: r.message + (r.note ? ` ${r.note}` : ""), tone: "info" });
    } catch (e: any) {
      setMsg({ t: e.message, tone: "danger" });
    }
  }

  return (
    <div>
      <PageHeader title="예방 모니터링" desc="최근 움직임 변화와 기준선 이탈 추세를 살펴보고, 사고 확정이 아닌 사전 확인이 필요한 징후를 찾습니다." right={<SimBadge />} />
      <FilterBar f={f} set={setF} workState />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]">
        <Card title="작업자 목록" className="max-h-[900px] overflow-y-auto">
          {list.loading && !list.data ? <Spinner /> : list.error && !list.data ? <ErrorBox error={list.error} onRetry={list.reload} /> : !list.data?.length ? <Empty title="조건에 맞는 작업자가 없습니다." /> : (
            <ul className="space-y-2">
              {list.data.map((w) => (
                <li key={w.id}>
                  <button onClick={() => { setSel(w.id); router.replace(`/prevention?worker=${w.id}`); }} aria-pressed={sel === w.id} className={`card w-full border-l-4 p-3 text-left ${(STATUS[w.status] || STATUS.unknown).bar} ${sel === w.id ? "ring-2 ring-brand" : "hover:bg-slate-50"}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-navy">{w.alias}</span>
                      <StatusBadge status={w.status} size="sm" />
                    </div>
                    <div className="text-[11px] text-muted">{w.trade} · {w.work_state_label}</div>
                    <div className="mt-1.5 flex items-center justify-between">
                      <ScoreBar score={w.status === "unknown" || w.status === "disconnected" ? null : w.score} />
                      <span className="text-[11px] text-muted">{ago(w.last_seen)}</span>
                    </div>
                    <div className="mt-1 flex gap-2"><Delta label="10초" v={w.delta["10s"]} /><Delta label="1분" v={w.delta["1m"]} /><Delta label="5분" v={w.delta["5m"]} /></div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="space-y-4">
          {!sel || !cur ? <Card><Empty title="작업자를 선택해 주세요." /></Card> : (
            <>
              <Card
                title={`${cur.alias} · 위험징후 추세`}
                right={<Link href={`/workers/${cur.id}`} className="text-[13px] font-semibold text-brand">작업자 상세</Link>}
              >
                <div className="mb-2 flex flex-wrap items-center gap-3">
                  <StatusBadge status={cur.status} size="lg" />
                  <Delta label="10초" v={trend.data?.delta?.["10s"]} />
                  <Delta label="1분" v={trend.data?.delta?.["1m"]} />
                  <Delta label="5분" v={trend.data?.delta?.["5m"]} />
                </div>
                {trend.loading && !trend.data ? <Spinner /> : trend.data?.points?.length ? (
                  <ScoreTrend points={trend.data.points.map((p: any) => ({ t: p.ts, score: p.score }))} withMax={false} height={240} />
                ) : <Empty title="최근 30분 동안 분석된 데이터가 없습니다." desc="데이터 없음과 정상 상태는 다릅니다." />}
                <div className="mt-2 space-y-1">
                  <ScoreHelp />
                  <p className="text-xs text-muted">{trend.data?.notice} {trend.data?.baseline_note}</p>
                </div>
              </Card>

              <div className="grid gap-4 md:grid-cols-2">
                <Card title="주요 기여 특징">
                  {la?.features?.length ? la.features.map((x: any) => (
                    <div key={x.key} className="mb-2">
                      <div className="flex justify-between text-[12.5px]"><span>{x.label}</span><span className="tnum font-semibold">{x.contribution}점</span></div>
                      <div className="mt-0.5 h-2 overflow-hidden rounded bg-slate-200"><div className="h-full bg-brand" style={{ width: `${Math.min(100, x.contribution * 2.5)}%` }} /></div>
                    </div>
                  )) : <p className="text-sm text-muted">계산된 특징이 없습니다(입력 누락·기준 미설정 가능).</p>}
                  {la?.excluded_features?.map((t: string) => <p key={t} className="text-[11px] text-muted">{t}</p>)}
                  {la?.reasons?.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5 text-[12.5px]">{la.reasons.slice(0, 4).map((r: string, i: number) => <li key={i}>{r}</li>)}</ul>}
                </Card>
                <Card title="기준선과의 차이 (상위 변수)">
                  {trend.data?.baseline_diffs?.length ? (
                    <table className="w-full">
                      <thead><tr>{["센서", "변수", "입력", "기준 중심", "차이(반폭 대비)"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
                      <tbody>{trend.data.baseline_diffs.slice(0, 6).map((d: any) => (
                        <tr key={d.placement + d.axis}><td className="td">{d.label}</td><td className="td font-semibold">{d.axis}</td><td className="td tnum">{num(d.value, 2)}</td><td className="td tnum">{num(d.center, 2)}</td><td className={`td tnum ${Math.abs(d.diff_ratio) > 1 ? "font-bold text-danger" : ""}`}>{d.diff_ratio > 0 ? "+" : ""}{d.diff_ratio}배</td></tr>
                      ))}</tbody>
                    </table>
                  ) : <p className="text-sm text-muted">비교할 입력값 또는 정상 기준이 없습니다.</p>}
                  <p className="mt-2 text-[11px] text-muted">1배를 넘으면 정상 기준 범위를 벗어난 것입니다.</p>
                </Card>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <Card title="데이터 품질">
                  <dl className="grid grid-cols-2 gap-2 text-[13px]">
                    <dt className="text-muted">품질</dt><dd className="font-semibold">{trend.data?.data_quality.quality === "ok" ? "정상 수신(3센서)" : trend.data?.data_quality.quality === "partial" ? "일부 센서 누락" : "사용 불가"}</dd>
                    <dt className="text-muted">유효 샘플(30분)</dt><dd className="tnum">{trend.data?.data_quality.valid_samples ?? 0}개</dd>
                    <dt className="text-muted">분석 센서</dt><dd className="tnum">{trend.data?.data_quality.analyzed_sensors ?? 0}/3</dd>
                    <dt className="text-muted">최종 수신</dt><dd className={cur.stale ? "font-semibold text-danger" : ""}>{ago(cur.last_seen)} <span className="tnum text-xs text-muted">({fmt(cur.last_seen)})</span></dd>
                  </dl>
                  {cur.status_note && <div className="mt-2"><Notice tone="warn">{cur.status_note}</Notice></div>}
                </Card>
                <Card title="작업자 확인 요청">
                  <div className="rounded-lg border border-line bg-slate-50 p-3 text-[13px]">
                    <div className="mb-1 flex items-center gap-1.5 font-semibold text-navy"><BellRing size={14} aria-hidden /> 작업자 화면에 표시되는 안내</div>
                    <p>{WORKER_MSG[cur.status] || "현재 확인이 필요한 경고가 없습니다. 정상 범위 표시는 안전을 보증하지 않습니다."}</p>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <button className="btn-secondary" disabled={!can("worker.proxy")} onClick={() => post(`/api/workers/${cur.id}/response`, { response: "ack" })}>확인했습니다</button>
                      <button className="btn-danger" disabled={!can("worker.proxy")} onClick={() => post(`/api/workers/${cur.id}/response`, { response: "help" })}>도움이 필요합니다</button>
                    </div>
                    <p className="mt-2 text-[11px] text-muted">시연용: 안전관리자가 작업자 응답을 대행 입력합니다(이력에 대행으로 기록). 작업자 응답만으로 관리자 경보는 종료되지 않습니다. SOS는 별도 긴급 경로입니다.</p>
                  </div>
                  <button className="btn-primary mt-3 w-full" disabled={!can("alerts.handle")} onClick={() => post(`/api/workers/${cur.id}/check-request`)}>작업자에게 확인 요청 보내기</button>
                  {msg && <div className="mt-2"><Notice tone={msg.tone}>{msg.t}</Notice></div>}
                </Card>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function PreventionPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Inner />
    </Suspense>
  );
}
