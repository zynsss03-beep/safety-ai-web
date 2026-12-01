"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { FlaskConical, Trash2 } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useData } from "@/lib/live";
import { ACC_AXES, AXES, AXIS_UNIT, PLACEMENTS, PLACEMENT_LABEL, WORK_STATES, WORK_STATE_LABEL, fmt, num } from "@/lib/format";
import { SensorEvidence } from "@/components/Evidence";
import { Card, Confirm, ErrorBox, FieldError, Notice, PageHeader, ScoreHelp, Select, SimBadge, Spinner, StatusBadge } from "@/components/ui";

type Vals = Record<string, Record<string, string>>;
const emptyVals = (): Vals => Object.fromEntries(PLACEMENTS.map((p) => [p, Object.fromEntries(AXES.map((a) => [a, ""]))]));

// ----- 예시 값 (철근공 기준 데모 프로필 기준으로 계산. 다른 공종은 기준 폭이 조금 달라 결과가 다를 수 있음)
const CENTER_AZ = 9.8;
const BASE_HALF: any = {
  chest: { ax: 2.5, ay: 2.5, az: 2.5, gx: 0.8, gy: 0.8, gz: 0.6 },
  left_shoe: { ax: 6, ay: 5, az: 7, gx: 3, gy: 3.5, gz: 2 },
  right_shoe: { ax: 6, ay: 5, az: 7, gx: 3, gy: 3.5, gz: 2 },
};
const SCALE: any = { walking: [1, 1], stairs: [1.25, 1.25], repetitive: [1.1, 0.5], rest: [0.35, 0.35] };
function sv(pl: string, a: string, state: string, k: number) {
  const sc = SCALE[state][pl === "chest" ? 0 : 1];
  const half = Math.max(BASE_HALF[pl][a] * sc, ACC_AXES.includes(a) ? 0.5 : 0.08);
  const c = a === "az" ? CENTER_AZ : 0;
  return (c + k * half).toFixed(2);
}
function sample(state: string, dev: any = {}, wobble = 0.1): Record<string, Record<string, string>> {
  const out: any = {};
  PLACEMENTS.forEach((p, pi) => {
    out[p] = {};
    AXES.forEach((a, ai) => {
      const k = dev[p]?.[a] ?? wobble * Math.sin(ai * 1.3 + pi * 0.7 + 1);
      out[p][a] = sv(p, a, state, k);
    });
  });
  return out;
}
function presets(state: string) {
  const L = "left_shoe";
  const still = { chest: { ax: "0.05", ay: "0.02", az: "9.81", gx: "0.01", gy: "0", gz: "0.01" }, left_shoe: { ax: "0.04", ay: "0.03", az: "9.80", gx: "0.02", gy: "0.01", gz: "0" }, right_shoe: { ax: "0.03", ay: "0.02", az: "9.82", gx: "0", gy: "0.01", gz: "0.01" } };
  const impact = { chest: { ax: "18", ay: "-22", az: "58", gx: "3", gy: "-2", gz: "2.5" }, left_shoe: { ax: "35", ay: "20", az: "48", gx: "6", gy: "-5", gz: "3" }, right_shoe: { ax: "12", ay: "8", az: "25", gx: "2", gy: "1.5", gz: "1" } };
  return [
    { id: "normal", label: "정상 보행 값", desc: "모든 값이 정상 기준 안에 있습니다.", samples: [sample(state)] },
    { id: "single", label: "단일 축 이탈 (왼쪽 안전화 ax)", desc: "한 축만 기준을 벗어나 '주의'가 표시됩니다.", samples: [sample(state, { [L]: { ax: 2.2 } })] },
    {
      id: "drift",
      label: "좌우 발 편차 증가 (5단계)",
      desc: "'다음 샘플 추가'를 누를 때마다 편차가 커집니다. 연속 이탈이 지속되면 사전 경고가 됩니다.",
      samples: [sample(state, { [L]: { ax: 0.5 } }), sample(state, { [L]: { ax: 1.6, gz: 1.3 } }), sample(state, { [L]: { ax: 2.0, ay: 1.6, gz: 1.6 } }), sample(state, { [L]: { ax: 2.4, ay: 2.0, gz: 2.0, gx: 1.6 } }), sample(state, { [L]: { ax: 2.8, ay: 2.4, gz: 2.4, gx: 2.0 }, chest: { gx: 1.5, ax: 1.5 } })],
    },
    { id: "impact", label: "충격 후 움직임 정지 (6단계)", desc: "충격 한 번만으로는 확정하지 않고, 이후 정지가 이어질 때 '긴급 의심'이 됩니다.", samples: [sample(state), sample(state), impact, still, still, still] },
    { id: "missing", label: "센서 1개 입력 누락", desc: "오른쪽 안전화를 비워 '판단 불가'가 되는지 확인합니다.", samples: [{ ...sample(state), right_shoe: Object.fromEntries(AXES.map((a) => [a, ""])) } as any] },
    { id: "tool", label: "진동 공구 (상체 일시 이탈)", desc: "일시적 이탈은 '주의'로 표시되고 지속성 조건은 충족하지 않습니다.", samples: [sample(state, { chest: { ax: 1.9, ay: 1.7, gx: 2.1, gy: 1.9, gz: 2.2 } })] },
  ];
}

export default function ManualInputPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can } = useAuth();
  const worker = useData<any>(`/api/workers/${id}`);
  const workers = useData<any[]>("/api/workers", { poll: 120000 });
  const hist = useData<any[]>(`/api/workers/${id}/manual-entries`);
  const [state, setState] = useState("walking");
  const [vals, setVals] = useState<Vals>(emptyVals());
  const [fields, setFields] = useState<Record<string, string>>({});
  const [formErr, setFormErr] = useState<string | null>(null);
  const [result, setResult] = useState<any>(null);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [preset, setPreset] = useState<{ id: string; idx: number } | null>(null);
  const [sampleNo, setSampleNo] = useState(1);
  const [del, setDel] = useState<any>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (worker.data?.work_state) setState(worker.data.work_state);
  }, [worker.data?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const w = worker.data;
  const list = presets(state);
  const cur = preset ? list.find((p) => p.id === preset.id) : null;

  function loadPreset(pid: string) {
    const p = presets(state).find((x) => x.id === pid);
    if (!p) return;
    setPreset({ id: pid, idx: 0 });
    setVals(p.samples[0] as any);
    setFields({});
    setFormErr(null);
  }

  async function submit(advance: boolean) {
    if (busy) return;
    setBusy(true);
    setFields({});
    setFormErr(null);
    try {
      const r = await api<any>("/api/manual-sensor-entries", {
        method: "POST",
        body: { worker_id: id, work_state: state, readings: vals, client_request_id: (crypto as any).randomUUID?.() || String(Date.now()) },
      });
      setResult(r.assessment);
      setAlerts(r.alerts || []);
      hist.reload();
      worker.reload();
      if (advance) {
        setSampleNo((n) => n + 1);
        if (preset && cur && preset.idx + 1 < cur.samples.length) {
          setVals(cur.samples[preset.idx + 1] as any);
          setPreset({ id: preset.id, idx: preset.idx + 1 });
        }
      }
      setTimeout(() => resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    } catch (e: any) {
      if (e instanceof ApiError && e.status === 422) {
        setFields(e.fields || {});
        setFormErr(e.message);
        setResult(null);
      } else setFormErr(e.message);
    }
    setBusy(false);
  }

  if (worker.loading && !w) return <Spinner />;
  if (worker.error && !w) return <ErrorBox error={worker.error} onRetry={worker.reload} />;
  if (!w) return null;

  const set = (p: string, a: string, v: string) => {
    setVals((x) => ({ ...x, [p]: { ...x[p], [a]: v } }));
    setFields((f) => {
      const n = { ...f };
      delete n[`${p}.${a}`];
      return n;
    });
  };

  return (
    <div>
      <PageHeader
        title="가상 센서 데이터 입력"
        desc="센서 변수값을 직접 입력하여 정상 기준과 비교합니다."
        right={<span className="inline-flex items-center gap-1.5 rounded-full border border-sky-400 bg-sky-50 px-3 py-1.5 text-sm font-bold text-info"><FlaskConical size={15} aria-hidden />수동 입력(시뮬레이션)</span>}
      />
      <div className="mb-4"><Notice tone="warn">실제 센서 측정값이 아니며, 입력값 기반 규칙 판정입니다. 단일 입력값만으로 넘어짐·사고·부상을 확정하지 않습니다. 수동 입력 데이터는 실제 센서 학습 데이터로 자동 편입되지 않습니다.</Notice></div>

      <Card title="입력 전 설정" className="mb-4">
        <div className="grid gap-3 md:grid-cols-4">
          <div>
            <label className="label" htmlFor="worker">작업자</label>
            <select id="worker" className="input" value={id} onChange={(e) => router.push(`/workers/${e.target.value}/manual-input`)}>
              {(workers.data || [w]).map((x: any) => <option key={x.id} value={x.id}>{x.alias} ({x.id})</option>)}
            </select>
          </div>
          <div>
            <span className="label">공종 (기준 프로필 적용 기준)</span>
            <div className="flex min-h-[44px] items-center rounded-lg border border-line bg-slate-50 px-3 text-sm font-semibold text-navy">{w.trade}</div>
          </div>
          <div>
            <label className="label" htmlFor="state">작업 상태</label>
            <select id="state" className="input" value={state} onChange={(e) => setState(e.target.value)}>
              {WORK_STATES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </div>
          <div>
            <span className="label">단위 / 입력 시각</span>
            <div className="flex min-h-[44px] items-center rounded-lg border border-line bg-slate-50 px-3 text-[13px] text-ink">가속도 m/s² · 각속도 rad/s · 서버 수신 시각(KST)</div>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-[260px] flex-1">
            <label className="label" htmlFor="preset">예시 시나리오 불러오기</label>
            <select id="preset" className="input" value={preset?.id || ""} onChange={(e) => e.target.value && loadPreset(e.target.value)}>
              <option value="">예시를 선택하세요</option>
              {list.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </div>
          <button className="btn-secondary" onClick={() => { setVals(emptyVals()); setFields({}); setFormErr(null); setPreset(null); setSampleNo(1); }}>입력 초기화</button>
        </div>
        {cur && <p className="mt-2 text-[13px] text-ink">{cur.desc} <b className="text-brand">예시 {preset!.idx + 1}/{cur.samples.length}</b> <span className="text-muted">(철근공 기준 데모 프로필로 계산한 값)</span></p>}
      </Card>

      <div ref={resultRef}>
        {result && (
          <Card title="분석 결과" className="mb-4" right={<SimBadge text="수동 입력(시뮬레이션)" />}>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <StatusBadge status={result.status} size="lg" />
              <div className="text-sm"><span className="text-muted">분석된 센서</span> <b className="tnum">{result.summary.analyzed_sensors}/3</b></div>
              <div className="text-sm"><span className="text-muted">기준 이탈 변수</span> <b className="tnum">{result.summary.deviation_count}개</b></div>
              <div className="text-sm"><span className="text-muted">위험징후 점수</span> <b className="tnum">{result.score === null ? "-" : `${num(result.score)}점`}</b></div>
              <div className="text-sm"><span className="text-muted">분석 시각</span> <b className="tnum">{fmt(result.ts)}</b></div>
              <div className="text-sm"><span className="text-muted">데이터 출처</span> <b>{result.source_label}</b></div>
            </div>
            {result.message && result.status !== "normal" && <div className="mt-3"><Notice tone={result.status === "unknown" ? "info" : "warn"}>{result.message}</Notice></div>}
            {result.status === "normal" && <div className="mt-3"><Notice>모든 필수 입력이 유효하고 등록된 기준 안에 있습니다. 정상 범위 표시는 안전을 보증하지 않습니다.</Notice></div>}
            <div className="mt-3"><SensorEvidence sensors={result.sensors} /></div>
            {result.reasons?.length > 0 && <ul className="mt-3 list-disc space-y-1 pl-5 text-[13px]">{result.reasons.map((r: string, i: number) => <li key={i}>{r}</li>)}</ul>}
            {result.persistence && (
              <p className="mt-2 text-[13px] text-muted">
                지속성: 연속 {result.persistence.required}회 기준 / 센서별 연속 이탈 {PLACEMENTS.map((p) => `${PLACEMENT_LABEL[p]} ${result.persistence.sensors[p]}회`).join(", ")} → 조건 {result.persistence.met ? "충족(사전 경고 이상)" : "미충족"}. 수동 입력 샘플은 실제 25Hz 센서 데이터가 아닙니다.
              </p>
            )}
            {alerts.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {alerts.map((a) => (
                  <Link key={a.id} href={`/alerts?id=${a.id}`} className="btn-secondary btn-sm">
                    경보 {a.id} {a.event === "created" ? "생성" : a.event === "escalated" ? "심각도 상승" : "갱신"} · {a.severity_label}
                  </Link>
                ))}
              </div>
            )}
            <div className="mt-2"><ScoreHelp /></div>
          </Card>
        )}
      </div>

      {formErr && <div className="mb-3"><Notice tone="danger">{formErr}</Notice></div>}

      <div className="mb-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {PLACEMENTS.map((p) => (
          <Card key={p} title={`${PLACEMENT_LABEL[p]}`} right={<span className="text-xs text-muted">센서 ID S-{w.id}-{p === "chest" ? "C" : p === "left_shoe" ? "L" : "R"}</span>}>
            {([["가속도 (ax, ay, az)", ACC_AXES], ["각속도 (gx, gy, gz)", ["gx", "gy", "gz"]]] as [string, string[]][]).map(([title, axes]) => (
              <fieldset key={title} className="mb-3">
                <legend className="mb-1.5 text-[13px] font-semibold text-navy">{title}</legend>
                <div className="grid grid-cols-3 gap-2">
                  {axes.map((a) => {
                    const key = `${p}.${a}`;
                    return (
                      <div key={a}>
                        <label className="label" htmlFor={key}>{a} <span className="font-normal text-muted">({AXIS_UNIT[a]})</span></label>
                        <input id={key} className={`input tnum ${fields[key] ? "input-err" : ""}`} inputMode="decimal" autoComplete="off" placeholder={a === "az" ? "예: 9.80" : "예: 0.35"} value={vals[p][a]} onChange={(e) => set(p, a, e.target.value)} aria-invalid={!!fields[key]} aria-describedby={fields[key] ? key + "-err" : undefined} />
                      </div>
                    );
                  })}
                </div>
                {axes.map((a) => fields[`${p}.${a}`] && <div key={a} id={`${p}.${a}-err`}><FieldError msg={`${a}: ${fields[`${p}.${a}`]}`} /></div>)}
              </fieldset>
            ))}
            {fields[p] && <FieldError msg={fields[p]} />}
            <p className="text-[11px] text-muted">센서를 사용하지 않으려면 6개 칸을 모두 비워 두세요. 누락은 '판단 불가'로 처리되며 정상으로 간주하지 않습니다.</p>
          </Card>
        ))}
      </div>

      <div className="sticky bottom-16 z-10 mb-6 flex flex-wrap items-center gap-2 rounded-card border border-line bg-white/95 p-3 backdrop-blur lg:bottom-3">
        <button className="btn-primary" onClick={() => submit(false)} disabled={busy}>{busy ? "분석 중..." : "값 분석"}</button>
        <button className="btn-secondary" onClick={() => submit(true)} disabled={busy}>다음 샘플 추가</button>
        <span className="text-[13px] text-muted">현재 샘플 번호 <b className="tnum text-navy">#{sampleNo}</b> · 연속 입력은 시간순으로 저장되어 지속성 판정에 사용됩니다.</span>
      </div>

      <Card title="최근 입력 이력 (시간순)" right={<span className="text-xs text-muted">저장된 수동 입력 · 새로고침 후에도 유지</span>}>
        {hist.loading && !hist.data ? <Spinner /> : !hist.data?.length ? <p className="py-6 text-center text-sm text-muted">저장된 수동 입력 기록이 없습니다. 값을 입력하고 '값 분석'을 눌러 주세요.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px]">
              <thead><tr>{["입력 시각", "작업 상태", "통합 상태", "점수", "이탈 센서", "기준 버전", "입력자", ""].map((h, i) => <th key={i} className="th">{h}</th>)}</tr></thead>
              <tbody>
                {hist.data.map((h) => (
                  <tr key={h.id}>
                    <td className="td tnum">{fmt(h.ts)}</td>
                    <td className="td">{WORK_STATE_LABEL[h.work_state]}</td>
                    <td className="td"><StatusBadge status={h.status} size="sm" /></td>
                    <td className="td tnum">{h.score === null ? "-" : num(h.score)}</td>
                    <td className="td text-[12px]">{PLACEMENTS.filter((p) => h.sensors?.[p]?.deviations?.length).map((p) => `${PLACEMENT_LABEL[p]}(${h.sensors[p].deviations.map((d: any) => d.axis).join(",")})`).join(" · ") || "-"}</td>
                    <td className="td tnum">{PLACEMENTS.map((p) => h.sensors?.[p]?.profile_version).filter(Boolean).map((v) => `v${v}`).filter((v, i, a) => a.indexOf(v) === i).join(", ") || "-"}</td>
                    <td className="td">{h.entered_by || "-"}</td>
                    <td className="td">{can("manual.delete") && <button className="btn-secondary btn-sm" onClick={() => setDel(h)} aria-label="입력 기록 삭제"><Trash2 size={14} aria-hidden /></button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Confirm
        open={!!del}
        danger
        title="입력 기록을 삭제할까요?"
        body="이 입력 기록은 분석 이력·지속성 판정에서 제외됩니다. 삭제는 감사로그에 남습니다. 이미 생성된 경보는 삭제되지 않습니다."
        confirmText="기록 삭제"
        onCancel={() => setDel(null)}
        onConfirm={async () => {
          try {
            await api(`/api/workers/${id}/manual-entries/${del.batch_id}`, { method: "DELETE" });
          } catch (e: any) {
            setFormErr(e.message);
          }
          setDel(null);
          hist.reload();
        }}
      />
    </div>
  );
}
