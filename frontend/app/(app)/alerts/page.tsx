"use client";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, CheckCircle2 } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useData } from "@/lib/live";
import { PLACEMENTS, PLACEMENT_LABEL, TRADES, fmt, num } from "@/lib/format";
import { AlertRows } from "@/components/common";
import { SensorEvidence } from "@/components/Evidence";
import { Card, Confirm, Empty, ErrorBox, FieldError, Notice, PageHeader, Select, SimBadge, Spinner, StatusBadge } from "@/components/ui";

const TABS = [
  { v: "", l: "전체" },
  { v: "open", l: "미처리 전체" },
  { v: "new", l: "미접수" },
  { v: "acknowledged", l: "확인 접수" },
  { v: "inspecting", l: "현장 확인 중" },
  { v: "acting", l: "조치 중" },
  { v: "done", l: "완료" },
];
const SEVERITIES = [
  { value: "", label: "전체 심각도" },
  { value: "caution", label: "주의" },
  { value: "warning", label: "사전 경고" },
  { value: "priority", label: "우선 확인" },
  { value: "emergency", label: "긴급 의심·SOS" },
  { value: "disconnected", label: "연결 끊김" },
];
const ACTION_KO: Record<string, string> = {
  created: "경보 생성",
  acknowledged: "확인 접수",
  assigned: "담당자 배정",
  inspecting: "현장 확인 시작",
  inspection_saved: "확인 결과·조치 저장",
  acting: "조치 중",
  recheck: "재확인",
  completed: "완료 처리",
  escalated: "심각도 상승",
  renotify: "미접수 재알림",
  worker_response: "작업자 응답",
  intervention: "조치 기록",
};

function AlertsInner() {
  const sp = useSearchParams();
  const router = useRouter();
  const { can } = useAuth();
  const selected = sp.get("id");
  const [tab, setTab] = useState(sp.get("status") || "");
  const [sev, setSev] = useState("");
  const [trade, setTrade] = useState("");
  const [zone, setZone] = useState("");
  const [assignee, setAssignee] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const q = new URLSearchParams();
  if (tab) q.set("status", tab);
  if (sev) q.set("severity", sev);
  if (trade) q.set("trade", trade);
  if (zone) q.set("zone", zone);
  if (assignee) q.set("assignee", assignee);
  if (from) q.set("date_from", new Date(from + "T00:00:00+09:00").toISOString());
  if (to) q.set("date_to", new Date(to + "T23:59:59+09:00").toISOString());
  const list = useData<any[]>(`/api/alerts${q.toString() ? "?" + q : ""}`);
  const zones = useData<any[]>("/api/zones", { poll: 600000 });
  const users = useData<any[]>(can("alerts.handle") ? "/api/users" : null, { poll: 600000 });
  const managers = (users.data || []).filter((u) => u.role === "safety_manager");
  const detail = useData<any>(selected ? `/api/alerts/${selected}` : null, { poll: 8000 });

  const select = (id: string | null) => router.replace(id ? `/alerts?id=${id}` : "/alerts");

  return (
    <div>
      <PageHeader title="경보 및 현장 확인" desc="경보를 우선순위에 따라 확인하고 담당자 배정과 현장 조치 결과를 기록합니다." right={<SimBadge />} />

      <div className="card mb-4 p-3">
        <div className="mb-3 flex flex-wrap gap-1" role="tablist" aria-label="처리 상태">
          {TABS.map((t) => (
            <button key={t.v} role="tab" aria-selected={tab === t.v} className={`btn-sm rounded-lg border px-3 text-[13px] font-semibold ${tab === t.v ? "border-brand bg-brand-light text-brand" : "border-line bg-white text-navy"}`} onClick={() => setTab(t.v)}>{t.l}</button>
          ))}
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
          <Select label="심각도" value={sev} onChange={setSev} options={SEVERITIES} />
          <Select label="공종" value={trade} onChange={setTrade} options={[{ value: "", label: "전체 공종" }, ...TRADES.map((t) => ({ value: t, label: t }))]} />
          <Select label="구역" value={zone} onChange={setZone} options={[{ value: "", label: "전체 구역" }, ...(zones.data || []).map((z) => ({ value: z.id, label: z.name }))]} />
          <Select label="담당자" value={assignee} onChange={setAssignee} options={[{ value: "", label: "전체 담당자" }, ...managers.map((m) => ({ value: m.id, label: m.display_name }))]} />
          <label><span className="sr-only">시작일</span><input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="기간 시작일" /></label>
          <label><span className="sr-only">종료일</span><input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} aria-label="기간 종료일" /></label>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className={selected ? "hidden lg:block" : ""}>
          {list.loading && !list.data ? <Spinner /> : list.error && !list.data ? <ErrorBox error={list.error} onRetry={list.reload} /> : <AlertRows alerts={list.data || []} selected={selected} onSelect={select} />}
        </div>
        <div className={selected ? "" : "hidden lg:block"}>
          {!selected ? (
            <Card><Empty title="경보를 선택해 주세요." desc="목록에서 경보를 누르면 근거, 처리 이력, 조치 입력이 표시됩니다. 긴급 의심·SOS 경보가 가장 위에 표시됩니다." /></Card>
          ) : detail.loading && !detail.data ? <Spinner /> : detail.error && !detail.data ? <ErrorBox error={detail.error} onRetry={detail.reload} /> : detail.data ? (
            <AlertDetail a={detail.data} managers={managers} reload={() => { detail.reload(); list.reload(); }} onBack={() => select(null)} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function AlertDetail({ a, managers, reload, onBack }: { a: any; managers: any[]; reload: () => void; onBack: () => void }) {
  const { can } = useAuth();
  const handle = can("alerts.handle");
  const [err, setErr] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [label, setLabel] = useState("");
  const [notes, setNotes] = useState("");
  const [action, setAction] = useState("");
  const [photo, setPhoto] = useState("");
  const [reResult, setReResult] = useState("resolved");
  const [reNote, setReNote] = useState("");
  const [confirmDone, setConfirmDone] = useState(false);
  useEffect(() => {
    setErr(null);
    setLabel("");
    setNotes("");
    setAction("");
    setPhoto("");
  }, [a.id]);

  async function run(fn: () => Promise<any>) {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      reload();
    } catch (e: any) {
      setErr(e);
    }
    setBusy(false);
  }
  const post = (p: string, body?: any, method = "POST") => run(() => api(p, { method, body: body ?? {} }));
  const det = a.detail || {};
  const sensors = det.sensors || {};
  const hasInput = Object.values(sensors).some((s: any) => s?.values);
  const resolvedRecheck = a.timeline.filter((t: any) => t.action === "recheck").slice(-1)[0]?.outcome === "resolved";
  const isEm = a.severity === "emergency";

  return (
    <div className="space-y-4">
      <button className="btn-secondary lg:hidden" onClick={onBack}><ArrowLeft size={16} aria-hidden /> 목록으로</button>
      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={a.severity} label={a.severity_label} size="lg" />
          <span className="rounded border border-line bg-slate-50 px-2.5 py-1 text-xs font-bold text-navy">{a.status_label}</span>
          <span className="text-xs text-muted">{a.id}</span>
        </div>
        <h2 className="mt-2 text-lg font-bold text-navy">{a.title}</h2>
        <p className="mt-1 text-sm text-ink">{a.message}</p>
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-[13px] md:grid-cols-3">
          <div><dt className="text-muted">작업자 · 공종</dt><dd><Link className="font-semibold text-brand" href={`/workers/${a.worker_id}`}>{a.worker_alias}</Link> · {a.trade}</dd></div>
          <div><dt className="text-muted">발생 시각</dt><dd className="tnum">{fmt(a.created_at)}</dd></div>
          <div><dt className="text-muted">마지막 데이터 시각</dt><dd className="tnum">{fmt(a.last_data_at)}</dd></div>
          <div><dt className="text-muted">위치</dt><dd>{a.location_text}</dd></div>
          <div><dt className="text-muted">데이터 출처</dt><dd>{a.source_label}{a.is_seed ? " (시드 기록)" : ""}</dd></div>
          <div><dt className="text-muted">담당자</dt><dd>{a.assignee || "미배정"}</dd></div>
          <div><dt className="text-muted">위험징후 점수</dt><dd className="tnum">{a.score === null ? (a.kind === "sos" ? "해당 없음(SOS는 점수와 별도)" : "-") : `${num(a.score)}점`}</dd></div>
          <div><dt className="text-muted">분석 방식</dt><dd>규칙 기반 모드 ({a.model_version})</dd></div>
          <div><dt className="text-muted">동일 사건 묶음</dt><dd className="tnum">{a.count}건</dd></div>
        </dl>
        <p className="mt-2 text-xs text-muted">점수는 사고 발생 확률이 아닌 기준 이탈 정도입니다. 사고·부상 여부를 확정하지 않으며 현장 확인이 필요합니다.</p>
      </Card>

      <Card title="감지 근거">
        {a.reasons.length ? <ul className="list-disc space-y-1 pl-5 text-[13px]">{a.reasons.map((r: string, i: number) => <li key={i}>{r}</li>)}</ul> : <p className="text-sm text-muted">기록된 근거가 없습니다.</p>}
        {hasInput ? (
          <div className="mt-3 space-y-3">
            <SensorEvidence sensors={sensors} />
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px]"><thead><tr><th className="th">발생 당시 입력값</th>{["ax", "ay", "az", "gx", "gy", "gz"].map((x) => <th key={x} className="th">{x}</th>)}</tr></thead>
                <tbody>{PLACEMENTS.map((p) => sensors[p]?.values && <tr key={p}><td className="td">{PLACEMENT_LABEL[p]}</td>{["ax", "ay", "az", "gx", "gy", "gz"].map((x) => <td key={x} className="td tnum">{num(sensors[p].values[x], 2)}</td>)}</tr>)}</tbody></table>
            </div>
          </div>
        ) : det.sos ? <div className="mt-3"><Notice>작업자 SOS 요청입니다. 서버 수신 후 담당자 접수 상태는 아래 처리 이력에서 확인합니다.</Notice></div> : <p className="mt-3 text-xs text-muted">이 경보에는 센서 입력값 상세가 없습니다(시드 기록 또는 장애 경보).</p>}
      </Card>

      {handle && a.status !== "done" && (
        <Card title="처리 단계">
          <ol className="mb-3 flex flex-wrap gap-1 text-[12px]" aria-label="처리 단계">
            {["확인 접수", "현장 확인 중", "확인 결과·조치 저장", "재확인", "완료"].map((s, i) => {
              const idx = a.status === "new" ? 0 : a.status === "acknowledged" ? 1 : a.status === "inspecting" ? 2 : resolvedRecheck ? 4 : 3;
              return <li key={s} className={`rounded-full border px-2.5 py-1 font-semibold ${i < idx ? "border-green-300 bg-green-50 text-green-700" : i === idx ? "border-brand bg-brand-light text-brand" : "border-line text-muted"}`}>{i + 1}. {s}</li>;
            })}
          </ol>
          {err && <div className="mb-3"><Notice tone="danger">{err.message}</Notice></div>}

          {a.status === "new" && (
            <div className="space-y-2">
              <button className="btn-primary w-full min-h-[52px] text-base" disabled={busy} onClick={() => post(`/api/alerts/${a.id}/acknowledge`)}>경보 접수</button>
              <div className="flex gap-2">
                <div className="flex-1"><Select label="담당자 배정" value={a.assignee_id || ""} onChange={(v) => v && post(`/api/alerts/${a.id}`, { assignee_id: v }, "PATCH")} options={[{ value: "", label: "담당자 배정..." }, ...managers.map((m) => ({ value: m.id, label: m.display_name }))]} /></div>
              </div>
              {isEm && <Notice tone="danger">긴급 의심·SOS 경보는 미접수 상태가 {`60초`} 이상 이어지면 대체 담당자(현장소장)에게 재알림됩니다.</Notice>}
            </div>
          )}
          {a.status === "acknowledged" && <button className="btn-primary w-full min-h-[52px] text-base" disabled={busy} onClick={() => post(`/api/alerts/${a.id}`, { status: "inspecting" }, "PATCH")}>현장 확인 시작</button>}

          {(a.status === "inspecting" || a.status === "acting") && (
            <div className="space-y-3">
              <div>
                <label className="label" htmlFor="label">확인 결과</label>
                <select id="label" className={`input ${err?.fields?.label ? "input-err" : ""}`} value={label} onChange={(e) => setLabel(e.target.value)}>
                  <option value="">확인 결과를 선택하세요</option>
                  {a.allowed_labels.map((l: string) => <option key={l} value={l}>{l}</option>)}
                </select>
                <FieldError msg={err?.fields?.label} />
              </div>
              <div><label className="label" htmlFor="notes">확인 메모</label><textarea id="notes" className="input min-h-[72px] py-2" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="현장에서 확인한 내용을 적어 주세요." /></div>
              <div><label className="label" htmlFor="action">조치 내용</label><textarea id="action" className={`input min-h-[72px] py-2 ${err?.fields?.action ? "input-err" : ""}`} value={action} onChange={(e) => setAction(e.target.value)} placeholder="예: 작업 중지 후 바닥 정리, 센서 재부착" /><FieldError msg={err?.fields?.action} /></div>
              <div><label className="label" htmlFor="photo">사진 첨부 (선택)</label><input id="photo" type="file" accept="image/*" className="input py-2" onChange={(e) => setPhoto(e.target.files?.[0]?.name || "")} /><p className="mt-1 text-[11px] text-muted">MVP는 파일 업로드를 저장하지 않고 파일명만 기록합니다.</p></div>
              <button className="btn-primary w-full" disabled={busy} onClick={() => post(`/api/alerts/${a.id}/inspections`, { label, notes, action, photo_name: photo || null })}>조치 내용 저장</button>
            </div>
          )}

          {a.status === "acting" && (
            <div className="mt-4 space-y-3 border-t border-line pt-4">
              <div className="text-[13px] font-semibold text-navy">재확인</div>
              <Select label="재확인 결과" value={reResult} onChange={setReResult} options={[{ value: "resolved", label: "이상 없음(안전조치 완료 확인)" }, { value: "continuing", label: "이상 지속, 추가 조치 필요" }]} />
              <input className="input" placeholder="재확인 메모 (선택)" value={reNote} onChange={(e) => setReNote(e.target.value)} aria-label="재확인 메모" />
              <button className="btn-secondary w-full" disabled={busy} onClick={() => post(`/api/alerts/${a.id}/recheck`, { result: reResult, note: reNote })}>재확인 기록 저장</button>
              <button className="btn-primary w-full" disabled={busy} onClick={() => setConfirmDone(true)}>완료 처리</button>
              <p className="text-[12px] text-muted">점수가 내려가거나 작업자가 응답해도 경보는 자동 종료되지 않습니다. 안전조치와 재확인을 기록한 뒤 완료할 수 있습니다.</p>
            </div>
          )}
        </Card>
      )}

      {!handle && a.status !== "done" && <Notice>경보 접수·조치는 안전관리자만 할 수 있습니다. 현재 역할은 열람만 가능합니다.</Notice>}
      {a.status === "done" && <Notice><span className="inline-flex items-center gap-1 font-semibold"><CheckCircle2 size={14} aria-hidden /> 완료된 경보입니다.</span> 완료 {fmt(a.completed_at)} · {a.assignee || "-"}</Notice>}

      <Card title="처리 이력">
        <ol className="space-y-2 border-l-2 border-line pl-4">
          {a.timeline.map((t: any) => (
            <li key={t.id} className="relative text-[13px]">
              <span className="absolute -left-[22px] top-1.5 h-2.5 w-2.5 rounded-full bg-brand" aria-hidden />
              <div className="flex flex-wrap items-center gap-2"><b className="text-navy">{ACTION_KO[t.action] || t.action}</b><span className="tnum text-xs text-muted">{fmt(t.ts)}</span><span className="text-xs text-muted">{t.actor_name}</span></div>
              {t.note && <div className="text-ink">{t.note}</div>}
            </li>
          ))}
        </ol>
        {a.inspections.length > 0 && (
          <div className="mt-3 border-t border-line pt-3">
            <div className="mb-1 text-[13px] font-semibold text-navy">현장 확인 결과</div>
            {a.inspections.map((i: any) => <div key={i.id} className="text-[13px]"><b>{i.label}</b> · 조치: {i.action} {i.notes ? `· 메모: ${i.notes}` : ""} {i.photo_name ? `· 사진: ${i.photo_name}` : ""} <span className="tnum text-xs text-muted">({fmt(i.checked_at)})</span></div>)}
          </div>
        )}
      </Card>

      <Card title="알림 전달 기록">
        {a.notifications.length === 0 ? <p className="text-sm text-muted">알림 기록이 없습니다.</p> : (
          <ul className="space-y-1.5 text-[12.5px]">
            {a.notifications.map((n: any) => (
              <li key={n.id} className="flex flex-wrap gap-x-2">
                <span className="rounded bg-slate-100 px-1.5 font-semibold">{n.audience === "worker" ? "작업자" : n.audience === "backup" ? "대체 담당자" : "안전관리자"}</span>
                <span className="tnum text-muted">{fmt(n.created_at)}</span>
                <span className={n.delivered ? "text-green-700" : "font-semibold text-danger"}>{n.delivered ? "화면 전달됨" : "접속 중인 화면 없음(기록만 저장)"}</span>
                <span>{n.acknowledged_at ? `접수 ${fmt(n.acknowledged_at)}` : "미접수"}</span>
                <span className="w-full text-ink">{n.message}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-[11px] text-muted">모바일 푸시는 MVP에서 지원하지 않으며 웹 화면과 브라우저 소리로 알립니다. 이 웹앱은 독립적인 현장 비상대응 체계를 대체하지 않습니다.</p>
      </Card>

      {a.related.length > 0 && <Card title="같은 작업자의 이전 경보"><AlertRows alerts={a.related} href /></Card>}

      <Confirm open={confirmDone} title="경보를 완료 처리할까요?" body="현장 확인·조치·재확인 기록을 확인했나요? 완료 후에는 처리 단계를 되돌릴 수 없습니다." confirmText="완료 처리" onCancel={() => setConfirmDone(false)} onConfirm={() => { setConfirmDone(false); post(`/api/alerts/${a.id}/complete`); }} />
    </div>
  );
}

export default function AlertsPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <AlertsInner />
    </Suspense>
  );
}
