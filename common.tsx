"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MapPin } from "lucide-react";
import { useData } from "@/lib/live";
import { ago, fmt, TRADES, WORK_STATES } from "@/lib/format";
import { Select, StatusBadge, ScoreBar, STATUS, Empty } from "./ui";

export type Filters = { trade: string; zone: string; status: string; q: string; work_state?: string };

export function qs(f: Partial<Filters>, extra: Record<string, string> = {}) {
  const p = new URLSearchParams();
  Object.entries({ ...f, ...extra }).forEach(([k, v]) => v && p.set(k, String(v)));
  const s = p.toString();
  return s ? `?${s}` : "";
}

const STATUS_OPTIONS = [
  { value: "", label: "전체 상태" },
  { value: "normal", label: "정상 범위" },
  { value: "caution", label: "주의" },
  { value: "warning", label: "사전 경고" },
  { value: "priority", label: "우선 확인" },
  { value: "emergency", label: "긴급 의심" },
  { value: "unknown", label: "판단 불가" },
  { value: "disconnected", label: "연결 끊김" },
  { value: "attention", label: "판단 불가·연결 끊김" },
];

// 선택한 조건을 화면 상단에 유지하는 필터 바
export function FilterBar({ f, set, workState = false }: { f: Filters; set: (n: Filters) => void; workState?: boolean }) {
  const zones = useData<any[]>("/api/zones", { poll: 600000 });
  return (
    <div className="card mb-4 grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-6" role="search" aria-label="작업자 필터">
      <label className="lg:col-span-2">
        <span className="sr-only">작업자 검색</span>
        <input className="input" placeholder="작업자 ID 또는 가명 검색" value={f.q} onChange={(e) => set({ ...f, q: e.target.value })} />
      </label>
      <Select label="공종" value={f.trade} onChange={(v) => set({ ...f, trade: v })} options={[{ value: "", label: "전체 공종" }, ...TRADES.map((t) => ({ value: t, label: t }))]} />
      <Select label="구역" value={f.zone} onChange={(v) => set({ ...f, zone: v })} options={[{ value: "", label: "전체 구역" }, ...(zones.data || []).map((z) => ({ value: z.id, label: z.name }))]} />
      <Select label="상태" value={f.status} onChange={(v) => set({ ...f, status: v })} options={STATUS_OPTIONS} />
      {workState ? (
        <Select label="작업 상태" value={f.work_state || ""} onChange={(v) => set({ ...f, work_state: v })} options={[{ value: "", label: "전체 작업 상태" }, ...WORK_STATES]} />
      ) : (
        <button className="btn-secondary" onClick={() => set({ trade: "", zone: "", status: "", q: "", work_state: "" })}>필터 초기화</button>
      )}
    </div>
  );
}

export function SensorDots({ sensors }: { sensors: any[] }) {
  const short: Record<string, string> = { chest: "상체", left_shoe: "왼발", right_shoe: "오른발" };
  return (
    <div className="flex gap-1">
      {sensors.map((s) => {
        const st = STATUS[s.status] || STATUS.unknown;
        const Icon = st.icon;
        return (
          <span key={s.placement} title={`${s.label}: ${st.label}${s.connection === "disconnected" ? " (연결 끊김)" : ""}`} className={`inline-flex items-center gap-0.5 rounded border px-1 py-0.5 text-[10px] font-semibold ${st.cls}`}>
            <Icon size={10} aria-hidden />
            {short[s.placement]}
          </span>
        );
      })}
    </div>
  );
}

export function LastSeen({ w }: { w: any }) {
  return (
    <span className={w.stale ? "font-semibold text-danger" : "text-muted"} title={fmt(w.last_seen)}>
      {ago(w.last_seen)}
      {w.stale && " · 최신 아님"}
    </span>
  );
}

export function WorkerTable({ workers, showTrend = false }: { workers: any[]; showTrend?: boolean }) {
  const router = useRouter();
  if (!workers.length) return <Empty title="조건에 맞는 작업자가 없습니다." desc="필터를 조정하거나 검색어를 확인해 주세요." />;
  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[820px]">
          <thead>
            <tr>
              {["작업자", "공종 · 작업 상태", "구역 / 위치", "상태", "위험징후 점수", "주요 이상 근거", "센서", "마지막 수신"].map((h) => (
                <th key={h} className="th">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {workers.map((w) => (
              <tr key={w.id} className="cursor-pointer hover:bg-slate-50" onClick={() => router.push(`/workers/${w.id}`)}>
                <td className="td">
                  <Link href={`/workers/${w.id}`} className="font-semibold text-brand hover:underline" onClick={(e) => e.stopPropagation()}>{w.alias}</Link>
                  <div className="text-[11px] text-muted">{w.id}</div>
                </td>
                <td className="td">{w.trade}<div className="text-[11px] text-muted">{w.work_state_label}</div></td>
                <td className="td">
                  {w.zone_name}
                  <div className="flex items-center gap-1 text-[11px] text-muted">
                    <MapPin size={11} aria-hidden />
                    {w.location ? w.location.zone_name : "위치 미확인"}
                  </div>
                </td>
                <td className="td"><StatusBadge status={w.status} /></td>
                <td className="td tnum"><ScoreBar score={w.status === "unknown" || w.status === "disconnected" ? null : w.score} /></td>
                <td className="td max-w-[280px] text-[12px] text-ink">{w.status_note && w.status !== "normal" && !w.reasons?.length ? w.status_note : (w.status !== "normal" && w.reasons?.[0]) || (w.status_note ?? "-")}</td>
                <td className="td"><SensorDots sensors={w.sensors} /></td>
                <td className="td text-[12px]"><LastSeen w={w} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 md:hidden">
        {workers.map((w) => (
          <li key={w.id}>
            <Link href={`/workers/${w.id}`} className={`card block border-l-4 p-3 ${(STATUS[w.status] || STATUS.unknown).bar}`}>
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-navy">{w.alias} <span className="text-[11px] font-normal text-muted">{w.id}</span></div>
                <StatusBadge status={w.status} size="sm" />
              </div>
              <div className="mt-1 text-[12px] text-muted">{w.trade} · {w.work_state_label} · {w.location ? w.location.zone_name : "위치 미확인"}</div>
              <div className="mt-2 flex items-center justify-between">
                <ScoreBar score={w.status === "unknown" || w.status === "disconnected" ? null : w.score} />
                <SensorDots sensors={w.sensors} />
              </div>
              <div className="mt-1.5 text-[12px] text-ink">{w.status !== "normal" ? (w.reasons?.[0] || w.status_note) : null}</div>
              <div className="mt-1 text-[11px]"><LastSeen w={w} /></div>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

export function AlertRows({ alerts, selected, onSelect, href = false }: { alerts: any[]; selected?: string | null; onSelect?: (id: string) => void; href?: boolean }) {
  if (!alerts.length) return <Empty title="표시할 경보가 없습니다." desc="조건에 맞는 경보가 없거나 아직 경보가 생성되지 않았습니다." />;
  return (
    <ul className="space-y-2">
      {alerts.map((a) => {
        const st = STATUS[a.severity] || STATUS.unknown;
        const body = (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <StatusBadge status={a.severity} label={a.severity_label} size="sm" />
                <span className="font-semibold text-navy">{a.worker_alias}</span>
                <span className="text-[11px] text-muted">{a.id}</span>
              </div>
              <span className="rounded border border-line bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-navy">{a.status_label}</span>
            </div>
            <div className="mt-1.5 text-[12.5px] text-ink">{a.reasons?.[0] || a.message}</div>
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted">
              <span className="tnum">발생 {fmt(a.created_at)}</span>
              <span>{a.trade} · {a.zone_name}</span>
              <span>담당 {a.assignee || "미배정"}</span>
              {a.count > 1 && <span>동일 사건 묶음 {a.count}건</span>}
              {a.is_seed && <span>시드 기록</span>}
            </div>
          </>
        );
        const cls = `card block w-full border-l-4 p-3 text-left ${st.bar} ${selected === a.id ? "ring-2 ring-brand" : "hover:bg-slate-50"}`;
        return (
          <li key={a.id}>
            {href ? (
              <Link href={`/alerts?id=${a.id}`} className={cls}>{body}</Link>
            ) : (
              <button type="button" className={cls} onClick={() => onSelect?.(a.id)} aria-pressed={selected === a.id}>{body}</button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
