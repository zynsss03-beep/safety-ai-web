"use client";
import { useState } from "react";
import { Siren } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useData } from "@/lib/live";
import { ago, fmt } from "@/lib/format";
import { Card, Confirm, Empty, ErrorBox, Notice, PageHeader, SimBadge, Spinner, StatusBadge } from "@/components/ui";

const GUIDE: Record<string, string> = {
  normal: "현재 정상 범위로 표시됩니다. 정상 표시는 안전을 보증하지 않습니다. 평소처럼 주변을 살피며 작업해 주세요.",
  caution: "움직임에서 일시적인 기준 이탈이 확인되었습니다. 안전한 장소에서 작업 상태를 확인해 주세요.",
  warning: "기준 이탈이 반복되고 있습니다. 안전한 장소에서 작업을 잠시 멈추고 상태를 확인해 주세요.",
  priority: "기준 이탈이 지속되고 있습니다. 작업을 중지하고 담당 안전관리자의 확인을 기다려 주세요.",
  emergency: "긴급 확인이 요청되었습니다. 담당자가 현장으로 이동합니다. 가능하면 응답해 주세요.",
  unknown: "센서 데이터가 부족하거나 오래되어 상태를 판정할 수 없습니다. 기존 현장 안전 절차를 유지해 주세요.",
  disconnected: "센서 연결이 끊겼습니다. 센서 착용 상태를 확인하고 기존 현장 안전 절차를 유지해 주세요.",
};

export default function MyPage() {
  const { me } = useAuth();
  const w = useData<any[]>("/api/workers", { poll: 5000 });
  const n = useData<any>("/api/notifications", { poll: 5000 });
  const [msg, setMsg] = useState<{ t: string; tone: "info" | "danger" } | null>(null);
  const [sos, setSos] = useState(false);
  const mine = w.data?.[0];

  if (w.loading && !w.data) return <Spinner />;
  if (w.error && !w.data) return <ErrorBox error={w.error} onRetry={w.reload} />;
  if (!mine) return <Empty title="연결된 작업자 정보가 없습니다." />;

  async function respond(r: "ack" | "help") {
    try {
      const x = await api<any>(`/api/workers/${mine.id}/response`, { method: "POST", body: { response: r } });
      setMsg({ t: `${x.message} 담당 안전관리자가 확인하기 전까지 경보는 유지됩니다.`, tone: "info" });
      n.reload();
    } catch (e: any) {
      setMsg({ t: e.message, tone: "danger" });
    }
  }
  async function sendSos() {
    setSos(false);
    try {
      const x = await api<any>(`/api/workers/${mine.id}/sos`, { method: "POST" });
      setMsg({ t: x.message, tone: "info" });
      w.reload();
      n.reload();
    } catch (e: any) {
      setMsg({ t: `SOS를 전송하지 못했습니다(${e.message}). 서버에 전달되지 않았습니다. 즉시 현장 비상 연락 절차를 이용해 주세요.`, tone: "danger" });
    }
  }

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="내 화면" desc={`${me?.display_name} · ${mine.trade} · ${mine.work_state_label}`} right={<SimBadge />} />
      <Card className="mb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <StatusBadge status={mine.status} size="lg" />
          <span className={`text-sm ${mine.stale ? "font-semibold text-danger" : "text-muted"}`}>최종 수신 {ago(mine.last_seen)}</span>
        </div>
        <p className="mt-3 text-[15px] leading-relaxed">{GUIDE[mine.status]}</p>
        {mine.status_note && <p className="mt-2 text-xs text-muted">{mine.status_note}</p>}
      </Card>

      <Card title="내 센서 상태" className="mb-4">
        <ul className="space-y-2">
          {mine.sensors.map((s: any) => (
            <li key={s.id} className="flex items-center justify-between gap-2 text-sm">
              <span>{s.label}</span>
              <span className="flex items-center gap-2"><StatusBadge status={s.status} size="sm" /><span className="text-xs text-muted">{ago(s.last_seen)}</span></span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-[11px] text-muted">센서 값은 수동 입력/시뮬레이션이며 실제 측정값이 아닙니다.</p>
      </Card>

      <Card title="확인 요청에 응답" className="mb-4">
        <div className="grid grid-cols-2 gap-3">
          <button className="btn-secondary min-h-[56px] text-base" onClick={() => respond("ack")}>확인했습니다</button>
          <button className="btn-danger min-h-[56px] text-base" onClick={() => respond("help")}>도움이 필요합니다</button>
        </div>
        <p className="mt-2 text-xs text-muted">응답은 기록되지만, 응답만으로 관리자 경보가 종료되거나 작업 재개가 승인되지 않습니다.</p>
      </Card>

      <button className="btn-critical mb-4 min-h-[64px] w-full text-lg" onClick={() => setSos(true)}>
        <Siren size={22} aria-hidden /> SOS 긴급 요청
      </button>
      {msg && <div className="mb-4"><Notice tone={msg.tone}>{msg.t}</Notice></div>}

      <Card title="내게 온 알림">
        {n.data?.items?.length ? (
          <ul className="space-y-2 text-sm">
            {n.data.items.slice(0, 10).map((x: any) => (
              <li key={x.id} className="border-b border-line pb-2">
                <div className="tnum text-xs text-muted">{fmt(x.created_at)} · {x.acknowledged_at ? "응답함" : "응답 대기"}</div>
                <div>{x.message}</div>
              </li>
            ))}
          </ul>
        ) : <Empty title="받은 알림이 없습니다." />}
        <p className="mt-2 text-[11px] text-muted">{n.data?.note}</p>
      </Card>

      <Confirm open={sos} danger title="SOS를 보낼까요?" body="담당 안전관리자에게 긴급 경보가 전달됩니다. 실제 위급 상황이 아니라면 취소해 주세요. 이 웹앱은 현장 비상대응 체계를 대체하지 않으므로 위급 시 기존 비상 연락 절차도 함께 이용해 주세요." confirmText="SOS 전송" onCancel={() => setSos(false)} onConfirm={sendSos} />
    </div>
  );
}
