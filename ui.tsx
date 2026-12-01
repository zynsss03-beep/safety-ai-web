"use client";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  Inbox,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Siren,
  Unplug,
  FlaskConical,
  Info,
} from "lucide-react";
import type { ReactNode } from "react";

// 상태 체계: 색상만이 아니라 아이콘과 문구를 함께 사용한다.
export const STATUS: Record<string, { label: string; cls: string; icon: any; bar: string; color: string }> = {
  normal: { label: "정상 범위", cls: "bg-green-50 text-green-700 border-green-200", icon: CheckCircle2, bar: "border-l-green-500", color: "#16A34A" },
  caution: { label: "주의", cls: "bg-amber-50 text-amber-700 border-amber-300", icon: AlertCircle, bar: "border-l-amber-500", color: "#D97706" },
  warning: { label: "사전 경고", cls: "bg-red-50 text-red-700 border-red-300", icon: AlertTriangle, bar: "border-l-red-500", color: "#DC2626" },
  priority: { label: "우선 확인", cls: "bg-red-100 text-red-800 border-red-400", icon: ShieldAlert, bar: "border-l-red-600", color: "#B91C1C" },
  emergency: { label: "긴급 의심", cls: "bg-red-900 text-white border-red-900", icon: Siren, bar: "border-l-red-900", color: "#991B1B" },
  unknown: { label: "판단 불가", cls: "bg-slate-100 text-slate-600 border-slate-300", icon: HelpCircle, bar: "border-l-slate-400", color: "#64748B" },
  disconnected: { label: "연결 끊김", cls: "bg-slate-200 text-slate-700 border-slate-400", icon: Unplug, bar: "border-l-slate-500", color: "#475569" },
};

export function StatusBadge({ status, label, size = "md" }: { status: string; label?: string; size?: "sm" | "md" | "lg" }) {
  const s = STATUS[status] || STATUS.unknown;
  const Icon = s.icon;
  const pad = size === "lg" ? "px-3 py-1.5 text-sm" : size === "sm" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs";
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border font-semibold whitespace-nowrap ${s.cls} ${pad}`}>
      <Icon size={size === "lg" ? 16 : 13} aria-hidden />
      {label || s.label}
    </span>
  );
}

export function SimBadge({ text = "시뮬레이션 데이터" }: { text?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-300 bg-sky-50 px-2.5 py-1 text-xs font-semibold text-info whitespace-nowrap">
      <FlaskConical size={13} aria-hidden />
      {text}
    </span>
  );
}

export function PageHeader({ title, desc, right }: { title: string; desc?: string; right?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-[22px] md:text-[26px] font-bold text-navy leading-tight">{title}</h1>
        {desc && <p className="mt-1 text-sm text-muted">{desc}</p>}
      </div>
      {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
    </div>
  );
}

export function Card({ title, right, children, className = "" }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card card-pad ${className}`}>
      {(title || right) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="text-[16px] font-semibold text-navy">{title}</h2>}
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export function Metric({ title, value, sub, onClick, status, active }: { title: string; value: ReactNode; sub?: string; onClick?: () => void; status?: string; active?: boolean }) {
  const s = status ? STATUS[status] : null;
  const Icon = s?.icon;
  const body = (
    <>
      <div className="flex items-center gap-1.5 text-[13px] font-semibold text-muted">
        {Icon && <Icon size={14} style={{ color: s!.color }} aria-hidden />}
        {title}
      </div>
      <div className="mt-1 text-[32px] font-bold leading-none text-navy tnum">{value}</div>
      {sub && <div className="mt-1.5 text-xs text-muted">{sub}</div>}
    </>
  );
  const cls = `card p-4 text-left w-full ${s ? `border-l-4 ${s.bar}` : ""} ${active ? "ring-2 ring-brand" : ""}`;
  return onClick ? (
    <button type="button" onClick={onClick} className={`${cls} hover:bg-slate-50`} aria-pressed={active}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function Spinner({ text = "불러오는 중입니다..." }: { text?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-12 text-muted" role="status">
      <Loader2 className="animate-spin" size={18} aria-hidden /> {text}
    </div>
  );
}

export function Empty({ title = "표시할 데이터가 없습니다.", desc, action }: { title?: string; desc?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 py-10 text-center text-muted">
      <Inbox size={28} aria-hidden />
      <div className="font-semibold text-navy">{title}</div>
      {desc && <div className="max-w-md text-sm">{desc}</div>}
      {action}
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: any; onRetry?: () => void }) {
  const offline = error?.code === "network";
  return (
    <div className="card border-red-200 bg-red-50 p-4" role="alert">
      <div className="font-semibold text-danger">{offline ? "서버에 연결할 수 없습니다" : "데이터를 불러오지 못했습니다"}</div>
      <div className="mt-1 text-sm text-red-900">{error?.message || "알 수 없는 오류입니다."}</div>
      {onRetry && (
        <button className="btn-secondary btn-sm mt-3" onClick={onRetry}>
          <RefreshCw size={14} aria-hidden /> 다시 시도
        </button>
      )}
    </div>
  );
}

export function Notice({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "warn" | "danger" }) {
  const cls = tone === "warn" ? "bg-amber-50 border-amber-200 text-amber-900" : tone === "danger" ? "bg-red-50 border-red-200 text-red-900" : "bg-sky-50 border-sky-200 text-sky-900";
  return (
    <div className={`flex gap-2 rounded-lg border px-3 py-2.5 text-[13px] ${cls}`}>
      <Info size={16} className="mt-0.5 shrink-0" aria-hidden />
      <div>{children}</div>
    </div>
  );
}

export function FieldError({ msg }: { msg?: string }) {
  return msg ? (
    <p className="mt-1 text-xs font-medium text-danger" role="alert">
      {msg}
    </p>
  ) : null;
}

export function ScoreHelp() {
  return <p className="text-xs text-muted">상대적 위험징후 지표(0~100): 관측된 움직임이 설정된 기준선에서 벗어난 정도이며, 사고 발생 확률이 아닙니다. 정상 표시도 안전을 보증하지 않습니다.</p>;
}

export function ScoreBar({ score }: { score: number | null | undefined }) {
  if (score === null || score === undefined) return <span className="text-muted">-</span>;
  const color = score >= 80 ? "#B91C1C" : score >= 60 ? "#DC2626" : score >= 40 ? "#D97706" : "#16A34A";
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-200" aria-hidden>
        <div className="h-full rounded-full" style={{ width: `${Math.min(100, score)}%`, background: color }} />
      </div>
      <span className="tnum text-[13px] font-semibold text-navy">{score.toFixed(1)}</span>
    </div>
  );
}

export function Confirm({ open, title, body, confirmText, onConfirm, onCancel, danger }: { open: boolean; title: string; body: ReactNode; confirmText: string; onConfirm: () => void; onCancel: () => void; danger?: boolean }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 md:items-center" role="dialog" aria-modal="true" aria-label={title} onKeyDown={(e) => e.key === "Escape" && onCancel()}>
      <div className="card w-full max-w-md p-5 shadow-xl">
        <h3 className="text-[17px] font-bold text-navy">{title}</h3>
        <div className="mt-2 text-sm text-ink">{body}</div>
        <div className="mt-5 flex justify-end gap-2">
          <button className="btn-secondary" onClick={onCancel} autoFocus>
            취소
          </button>
          <button className={danger ? "btn-danger" : "btn-primary"} onClick={onConfirm}>
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Select({ value, onChange, options, label, className = "" }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; label: string; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="sr-only">{label}</span>
      <select className="input" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
