"use client";
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Cpu } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useData } from "@/lib/live";
import { TRADES, WORK_STATE_LABEL, fmt } from "@/lib/format";
import { Card, Empty, ErrorBox, Metric, Notice, PageHeader, Select, SimBadge, Spinner } from "@/components/ui";

const REVIEW_KO: Record<string, string> = { pending: "검토 대기", approved: "승인", rejected: "반려" };
const REVIEW_CLS: Record<string, string> = { pending: "bg-amber-50 text-amber-700 border-amber-300", approved: "bg-green-50 text-green-700 border-green-200", rejected: "bg-slate-100 text-slate-600 border-slate-300" };

export default function LearningPage() {
  const { can } = useAuth();
  const [review, setReview] = useState("");
  const [trade, setTrade] = useState("");
  const [label, setLabel] = useState("");
  const [source, setSource] = useState("");
  const st = useData<any>("/api/learning/status");
  const p = new URLSearchParams();
  if (review) p.set("review_status", review);
  if (trade) p.set("trade", trade);
  if (label) p.set("label", label);
  if (source) p.set("source", source);
  const recs = useData<any[]>(`/api/learning/records${p.toString() ? "?" + p : ""}`);
  const [sel, setSel] = useState<any>(null);
  const [newLabel, setNewLabel] = useState("");
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);

  if (st.loading && !st.data) return <Spinner />;
  if (st.error && !st.data) return <ErrorBox error={st.error} onRetry={st.reload} />;
  const s = st.data;
  if (!s) return null;
  const tradeData = TRADES.map((t) => ({ name: t, 수집: s.collected.by_trade[t] || 0, 라벨: s.by_trade[t] || 0 }));

  async function decide(decision: "approve" | "reject") {
    setErr(null);
    try {
      await api(`/api/learning/records/${sel.id}`, { method: "PATCH", body: { decision, label: newLabel || sel.label, note } });
      setSel(null);
      recs.reload();
      st.reload();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  return (
    <div>
      <PageHeader title="데이터베이스 및 학습 관리" desc="수집된 데이터의 양과 검토 상태, 탐지 방식의 운영 상태를 관리합니다." right={<SimBadge />} />

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Metric title="전체 수집 데이터" value={s.collected.windows} sub="분석된 입력 구간 수" />
        <Metric title="검토 대기" value={s.records.pending} status="caution" sub="승인·반려 필요" />
        <Metric title="승인" value={s.records.approved} status="normal" />
        <Metric title="반려" value={s.records.rejected} status="unknown" />
        <Metric title="실제 하드웨어 데이터" value={s.hardware_records} sub="수동·시뮬레이션과 구분" />
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card title="모델 상태">
          <div className="flex items-start gap-3">
            <Cpu className="mt-0.5 shrink-0 text-brand" aria-hidden />
            <div>
              <div className="flex flex-wrap items-center gap-2"><span className="rounded border border-brand bg-brand-light px-2.5 py-1 text-sm font-bold text-brand">{s.model.label}</span><span className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1 text-sm font-bold text-amber-700">{s.model.status}</span></div>
              <p className="mt-2 text-[13px]">{s.model.message}</p>
              <p className="mt-1 text-[12px] text-muted">모델 버전·평가 지표는 실제 값이 있을 때만 표시합니다(현재 없음). {s.model.rollback_note}</p>
            </div>
          </div>
        </Card>
        <Card title="공종별 데이터 수">
          <div style={{ height: 200 }} role="img" aria-label="공종별 수집 구간 수와 라벨 기록 수 막대 그래프">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={tradeData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                <Tooltip />
                <Bar dataKey="수집" fill="#2563EB" isAnimationActive={false} />
                <Bar dataKey="라벨" fill="#94A3B8" isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 text-[12px] text-muted">
            {Object.entries(s.collected.by_source).map(([k, v]: any) => <span key={k}>{k}: <b className="tnum text-navy">{v}</b></span>)}
          </div>
        </Card>
      </div>

      <div className="mb-4"><Notice tone="warn">{s.notice}</Notice></div>

      <Card title="검토 대상 데이터">
        <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <Select label="검토 상태" value={review} onChange={setReview} options={[{ value: "", label: "전체 검토 상태" }, { value: "pending", label: "검토 대기" }, { value: "approved", label: "승인" }, { value: "rejected", label: "반려" }]} />
          <Select label="공종" value={trade} onChange={setTrade} options={[{ value: "", label: "전체 공종" }, ...TRADES.map((t) => ({ value: t, label: t }))]} />
          <Select label="라벨" value={label} onChange={setLabel} options={[{ value: "", label: "전체 라벨" }, ...s.labels.map((l: string) => ({ value: l, label: l }))]} />
          <Select label="출처" value={source} onChange={setSource} options={[{ value: "", label: "전체 출처" }, { value: "manual", label: "수동 입력(시뮬레이션)" }, { value: "scenario", label: "시나리오 재생" }, { value: "simulation", label: "시뮬레이션 데이터" }, { value: "hardware", label: "실제 센서" }]} />
        </div>
        <div className="grid gap-4 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <div className="overflow-x-auto">
            {recs.loading && !recs.data ? <Spinner /> : !recs.data?.length ? <Empty title="조건에 맞는 데이터가 없습니다." desc="현장 확인 결과가 저장되면 검토 대기 데이터가 이곳에 쌓입니다." /> : (
              <table className="w-full min-w-[640px]">
                <thead><tr>{["수집 시각", "작업자", "공종 · 작업 상태", "출처", "품질", "라벨", "검토 상태"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
                <tbody>
                  {recs.data.map((r) => (
                    <tr key={r.id} className={`cursor-pointer hover:bg-slate-50 ${sel?.id === r.id ? "bg-brand-light/40" : ""}`} onClick={() => { setSel(r); setNewLabel(r.label); setNote(""); setErr(null); }} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && (setSel(r), setNewLabel(r.label), setNote(""))}>
                      <td className="td tnum">{fmt(r.ts)}</td>
                      <td className="td">{r.alias || r.worker_id}</td>
                      <td className="td">{r.trade} · {WORK_STATE_LABEL[r.work_state] || r.work_state}</td>
                      <td className="td text-[12px]">{r.source_label}</td>
                      <td className="td">{r.quality === "ok" ? "정상" : r.quality}</td>
                      <td className="td font-semibold">{r.label}</td>
                      <td className="td"><span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${REVIEW_CLS[r.review_status]}`}>{REVIEW_KO[r.review_status]}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div>
            {!sel ? <Empty title="항목을 선택해 검토하세요." desc="경보 당시 근거와 현장 확인 결과를 확인하고 라벨을 정한 뒤 승인 또는 반려합니다." /> : (
              <div className="rounded-lg border border-line p-4">
                <div className="flex items-center justify-between"><b className="text-navy">검토 패널 #{sel.id}</b><span className="text-xs text-muted">{sel.source_label}</span></div>
                <dl className="mt-2 grid grid-cols-2 gap-1 text-[13px]">
                  <dt className="text-muted">작업자</dt><dd>{sel.alias || sel.worker_id}</dd>
                  <dt className="text-muted">경보</dt><dd>{sel.alert_id || "기준선 수집 구간"}</dd>
                  <dt className="text-muted">경보 당시 점수</dt><dd className="tnum">{sel.summary?.score ?? "-"}</dd>
                  <dt className="text-muted">현장 확인 결과</dt><dd>{sel.summary?.field_check || "-"}</dd>
                  <dt className="text-muted">검토자</dt><dd>{sel.reviewer || "-"} {sel.reviewed_at ? `(${fmt(sel.reviewed_at)})` : ""}</dd>
                </dl>
                {sel.summary?.reasons?.length > 0 && <ul className="mt-2 list-disc pl-5 text-[12.5px]">{sel.summary.reasons.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul>}
                {sel.source !== "hardware" && <p className="mt-2 text-[12px] text-info">이 데이터는 실제 하드웨어 데이터가 아니므로 하드웨어 학습셋에 자동 편입되지 않습니다.</p>}
                {can("learning.review") ? (
                  <div className="mt-3 space-y-2">
                    <label className="label" htmlFor="lbl">라벨</label>
                    <select id="lbl" className="input" value={newLabel} onChange={(e) => setNewLabel(e.target.value)}>{s.labels.map((l: string) => <option key={l}>{l}</option>)}</select>
                    <input className="input" placeholder="검토 메모 (선택)" value={note} onChange={(e) => setNote(e.target.value)} aria-label="검토 메모" />
                    {err && <p className="text-xs font-medium text-danger" role="alert">{err}</p>}
                    <div className="grid grid-cols-2 gap-2">
                      <button className="btn-primary" onClick={() => decide("approve")}>승인</button>
                      <button className="btn-secondary" onClick={() => decide("reject")}>반려</button>
                    </div>
                    <p className="text-[11px] text-muted">미확인 경보는 정상 라벨로 자동 편입되지 않습니다. 검토자와 검토 시각이 저장됩니다.</p>
                  </div>
                ) : <p className="mt-3 text-[12px] text-muted">검토 권한이 있는 안전관리자만 승인·반려할 수 있습니다.</p>}
              </div>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}
