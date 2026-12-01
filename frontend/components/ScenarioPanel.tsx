"use client";
import { useEffect, useState } from "react";
import { Pause, Play, RotateCcw, SkipForward } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useData } from "@/lib/live";
import { Card, Confirm, ErrorBox, Notice, SimBadge, Select, StatusBadge } from "./ui";

const STATE_KO: Record<string, string> = { idle: "대기", running: "재생 중", paused: "일시정지", finished: "종료" };

// 시나리오 선택·시작·일시정지·재개·초기화. 모든 값은 시뮬레이션 출처이며 수동 입력과 같은 분석 파이프라인을 거친다.
export function ScenarioPanel() {
  const { me, can } = useAuth();
  const sc = useData<any>(can("scenario.run") ? "/api/scenarios" : null, { poll: 1500 });
  const workers = useData<any[]>(can("scenario.run") ? "/api/workers" : null, { poll: 60000 });
  const [sid, setSid] = useState("B");
  const [wid, setWid] = useState("");
  const [speed, setSpeed] = useState("2");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<any>(null);
  const [confirm, setConfirm] = useState(false);

  useEffect(() => {
    if (!wid && workers.data?.length) setWid(workers.data.find((w) => w.id === "W-001")?.id || workers.data[0].id);
  }, [workers.data, wid]);

  if (!can("scenario.run")) return null;
  const st = sc.data?.state;
  const items: any[] = sc.data?.items || [];
  const cur = items.find((i) => i.id === sid);
  const manualMode = me?.data_mode === "manual";

  async function call(path: string, body?: any) {
    setErr(null);
    setMsg(null);
    try {
      const r = await api<any>(path, { method: "POST", body });
      if (r.removed_alerts !== undefined) setMsg(`초기화했습니다. 이 시나리오가 만든 미접수 경보 ${r.removed_alerts}건을 정리했습니다(접수·처리된 경보는 유지).`);
      sc.reload();
    } catch (e) {
      setErr(e);
    }
  }

  return (
    <Card title="시나리오 재생" right={<SimBadge text="시나리오 재생(시뮬레이션)" />}>
      {manualMode && <Notice tone="warn">현재 데이터 모드가 수동 입력입니다. 설정 &gt; 데이터 모드에서 '시나리오 재생'으로 전환해야 시작할 수 있습니다.</Notice>}
      <div className="mt-3 grid gap-2 md:grid-cols-[1fr_200px_110px]">
        <Select label="시나리오 선택" value={sid} onChange={setSid} options={items.map((i) => ({ value: i.id, label: i.title }))} />
        <Select label="대상 작업자" value={wid} onChange={setWid} options={(workers.data || []).map((w) => ({ value: w.id, label: `${w.alias} (${w.trade})` }))} />
        <Select label="재생 속도" value={speed} onChange={setSpeed} options={[{ value: "4", label: "느리게 4초" }, { value: "2", label: "보통 2초" }, { value: "0.8", label: "빠르게 0.8초" }]} />
      </div>
      {cur && (
        <p className="mt-2 text-[13px] text-ink">
          {cur.description} <span className="text-muted">(예상 결과: {cur.expect} · {cur.steps}단계)</span>
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="btn-primary" disabled={manualMode || st?.state === "running" || st?.state === "paused"} onClick={() => call("/api/scenarios/start", { scenario: sid, worker_id: wid, interval: Number(speed) })}>
          <Play size={16} aria-hidden /> 시작
        </button>
        <button className="btn-secondary" disabled={st?.state !== "running"} onClick={() => call("/api/scenarios/pause")}>
          <Pause size={16} aria-hidden /> 일시정지
        </button>
        <button className="btn-secondary" disabled={st?.state !== "paused"} onClick={() => call("/api/scenarios/resume")}>
          <Play size={16} aria-hidden /> 재개
        </button>
        <button className="btn-secondary" disabled={st?.state !== "paused"} onClick={() => call("/api/scenarios/step")}>
          <SkipForward size={16} aria-hidden /> 한 단계
        </button>
        <button className="btn-secondary" disabled={!st || st.state === "idle"} onClick={() => setConfirm(true)}>
          <RotateCcw size={16} aria-hidden /> 초기화
        </button>
      </div>
      {err && <div className="mt-3"><ErrorBox error={err} /></div>}
      {msg && <div className="mt-3"><Notice>{msg}</Notice></div>}
      {st && st.state !== "idle" && (
        <div className="mt-4 rounded-lg border border-line bg-slate-50 p-3 text-[13px]">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <b className="text-navy">{st.title}</b>
            <span>대상 {st.worker_alias}</span>
            <span className="rounded bg-white px-2 py-0.5 font-semibold">{STATE_KO[st.state]}</span>
            <span className="tnum">단계 {st.step}/{st.total}</span>
            <span className="text-muted">출처 {st.source}</span>
          </div>
          <div className="mt-1 text-ink">현재 단계: {st.label}</div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200" aria-hidden>
            <div className="h-full bg-brand" style={{ width: `${(100 * st.step) / st.total}%` }} />
          </div>
          {st.log?.length > 0 && (
            <ol className="mt-2 max-h-40 space-y-1 overflow-y-auto text-[12px]">
              {[...st.log].reverse().map((l: any) => (
                <li key={l.step} className="flex flex-wrap items-center gap-2">
                  <span className="tnum text-muted">#{l.step}</span>
                  {l.status && <StatusBadge status={l.status} size="sm" />}
                  {l.score !== null && l.score !== undefined && <span className="tnum">{Number(l.score).toFixed(1)}점</span>}
                  <span className="text-muted">{l.label}</span>
                  {l.error && <span className="text-danger">{l.error}</span>}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
      <Confirm
        open={confirm}
        title="시나리오를 초기화할까요?"
        body="진행을 멈추고 이전 시나리오 상태가 다음 실행에 섞이지 않도록 정리합니다. 이 실행이 만든 '미접수' 경보는 삭제되며 접수·처리된 경보와 시드 기록은 유지됩니다."
        confirmText="초기화"
        danger
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false);
          call("/api/scenarios/reset");
        }}
      />
    </Card>
  );
}
