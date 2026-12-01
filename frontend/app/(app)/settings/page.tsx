"use client";
import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useData } from "@/lib/live";
import { AXES, AXIS_UNIT, PLACEMENTS, PLACEMENT_LABEL, TRADES, WORK_STATES, fmt } from "@/lib/format";
import { ScenarioPanel } from "@/components/ScenarioPanel";
import { Card, Confirm, Empty, ErrorBox, FieldError, Notice, PageHeader, SimBadge, Spinner } from "@/components/ui";

const TABS = [
  { v: "mode", l: "데이터 모드·시나리오" },
  { v: "profiles", l: "정상 기준 프로필" },
  { v: "alerts", l: "경보 임계값·지속성" },
  { v: "recipients", l: "수신자·보존·최신성" },
  { v: "mapping", l: "작업자·센서 매핑" },
  { v: "users", l: "사용자·감사로그" },
  { v: "privacy", l: "개인정보·운영 원칙" },
];

export default function SettingsPage() {
  const [tab, setTab] = useState("mode");
  return (
    <div>
      <PageHeader title="설정" desc="센서·기준값·알림·데이터 모드를 관리합니다. 변경 이력은 감사로그에 남습니다." right={<SimBadge />} />
      <div className="mb-4 flex flex-wrap gap-1" role="tablist" aria-label="설정 메뉴">
        {TABS.map((t) => (
          <button key={t.v} role="tab" aria-selected={tab === t.v} className={`btn-sm rounded-lg border px-3 text-[13px] font-semibold ${tab === t.v ? "border-brand bg-brand-light text-brand" : "border-line bg-white text-navy"}`} onClick={() => setTab(t.v)}>{t.l}</button>
        ))}
      </div>
      {tab === "mode" && <ModeTab />}
      {tab === "profiles" && <ProfilesTab />}
      {tab === "alerts" && <AlertsTab />}
      {tab === "recipients" && <RecipientsTab />}
      {tab === "mapping" && <MappingTab />}
      {tab === "users" && <UsersTab />}
      {tab === "privacy" && <PrivacyTab />}
    </div>
  );
}

function useSettings() {
  const s = useData<any>("/api/settings", { poll: 60000 });
  return s;
}

async function patchSettings(body: any) {
  return api<any>("/api/settings", { method: "PATCH", body });
}

// ---------------------------------------------------------------- 데이터 모드
function ModeTab() {
  const { can, refresh } = useAuth();
  const s = useSettings();
  const [pending, setPending] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (s.loading && !s.data) return <Spinner />;
  if (s.error && !s.data) return <ErrorBox error={s.error} onRetry={s.reload} />;
  const cur = s.data?.settings.data_mode;
  const MODES = [
    { v: "manual", l: "수동 입력(시뮬레이션)", d: "사용자가 센서 변수값을 직접 입력합니다. 자동 공급되는 가상 데이터가 없어 일정 시간이 지나면 '최신 데이터 아님'으로 표시됩니다." },
    { v: "scenario", l: "시나리오 재생(시뮬레이션)", d: "결정론적 시나리오를 재생하고, 나머지 작업자에게 정상 범위의 가상 데이터를 주기적으로 공급합니다." },
    { v: "hardware", l: "실제 센서", d: "BLE 게이트웨이 연동 후 활성화됩니다(현장 실증 단계 P1). 현재는 선택할 수 없습니다." },
  ];
  async function change(v: string) {
    setErr(null);
    try {
      await patchSettings({ data_mode: v });
      s.reload();
      refresh();
    } catch (e: any) {
      setErr(e.message);
    }
    setPending(null);
  }
  return (
    <div className="space-y-4">
      <Card title="데이터 모드">
        <div className="grid gap-2 md:grid-cols-3">
          {MODES.map((m) => (
            <button key={m.v} disabled={m.v === "hardware" || !can("settings.alerts")} onClick={() => m.v !== cur && setPending(m.v)} aria-pressed={cur === m.v} className={`card p-3 text-left disabled:opacity-60 ${cur === m.v ? "ring-2 ring-brand" : "hover:bg-slate-50"}`}>
              <div className="flex items-center justify-between"><b className="text-navy">{m.l}</b>{cur === m.v && <span className="rounded bg-brand px-2 py-0.5 text-[11px] font-bold text-white">현재</span>}</div>
              <p className="mt-1 text-[12.5px] text-muted">{m.d}</p>
            </button>
          ))}
        </div>
        {err && <div className="mt-3"><Notice tone="danger">{err}</Notice></div>}
        {!can("settings.alerts") && <p className="mt-2 text-xs text-muted">데이터 모드는 안전관리자 또는 시스템 관리자만 변경할 수 있습니다.</p>}
      </Card>
      <ScenarioPanel />
      <Confirm open={!!pending} title="데이터 모드를 전환할까요?" body="전환하면 화면의 데이터 출처 라벨이 즉시 바뀝니다. 실제 센서 데이터가 아닌 시뮬레이션 모드임을 확인해 주세요." confirmText="전환" onCancel={() => setPending(null)} onConfirm={() => pending && change(pending)} />
    </div>
  );
}

// ---------------------------------------------------------------- 정상 기준 프로필
function ProfilesTab() {
  const { can } = useAuth();
  const edit = can("profiles.write");
  const combos = useData<any[]>("/api/sensor-threshold-profiles/combos", { poll: 60000 });
  const [trade, setTrade] = useState("철근공");
  const [state, setState] = useState("walking");
  const rows = useData<any[]>(`/api/sensor-threshold-profiles?trade=${encodeURIComponent(trade)}&work_state=${state}`, { poll: 60000 });
  const [draft, setDraft] = useState<Record<number, { min: string; max: string }>>({});
  const [reason, setReason] = useState("");
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ t: string; tone: "info" | "danger" } | null>(null);
  const [hist, setHist] = useState<{ id: number; items: any[] } | null>(null);
  const [cloneFrom, setCloneFrom] = useState("철근공|walking");
  const [cloneReason, setCloneReason] = useState("");

  useEffect(() => {
    setDraft({});
    setErrs({});
    setMsg(null);
    setHist(null);
  }, [trade, state]);

  const combo = combos.data?.find((c) => c.trade === trade && c.work_state === state);
  const items = rows.data || [];
  const changed = items.filter((r) => draft[r.id] && (Number(draft[r.id].min) !== r.min_value || Number(draft[r.id].max) !== r.max_value));

  async function save() {
    setErrs({});
    setMsg(null);
    try {
      await api("/api/sensor-threshold-profiles/bulk", { method: "PUT", body: { reason, updates: changed.map((r) => ({ id: r.id, min_value: draft[r.id].min, max_value: draft[r.id].max })) } });
      setMsg({ t: `${changed.length}개 기준을 새 버전으로 저장했습니다. 이전 버전과 변경 사유는 이력에 남고, 기존 경보에는 당시 기준 버전이 보존됩니다.`, tone: "info" });
      setDraft({});
      setReason("");
      rows.reload();
      combos.reload();
    } catch (e: any) {
      if (e instanceof ApiError && e.fields) setErrs(e.fields);
      setMsg({ t: e.message, tone: "danger" });
    }
  }
  async function clone() {
    const [ft, fs] = cloneFrom.split("|");
    try {
      await api("/api/sensor-threshold-profiles/clone", { method: "POST", body: { from_trade: ft, from_state: fs, to_trade: trade, to_state: state, reason: cloneReason } });
      setMsg({ t: "기준 프로필 18개를 복사해 만들었습니다. 현장 값에 맞게 수정해 주세요.", tone: "info" });
      rows.reload();
      combos.reload();
    } catch (e: any) {
      setMsg({ t: e.message, tone: "danger" });
    }
  }
  async function showHist(id: number) {
    const items = await api<any[]>(`/api/sensor-threshold-profiles/${id}/history`);
    setHist({ id, items });
  }

  return (
    <div className="space-y-4">
      <Notice tone="warn">표시된 기준값은 시연용 초기값이며 검증된 현장 기준이 아닙니다. 하한은 상한보다 작아야 하며 변경 사유는 필수입니다.</Notice>
      <Card title="공종 × 작업 상태">
        {combos.loading && !combos.data ? <Spinner /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px]">
              <thead><tr><th className="th">공종 \ 작업 상태</th>{WORK_STATES.map((w) => <th key={w.value} className="th">{w.label}</th>)}</tr></thead>
              <tbody>
                {TRADES.map((t) => (
                  <tr key={t}>
                    <td className="td font-semibold">{t}</td>
                    {WORK_STATES.map((w) => {
                      const c = combos.data?.find((x) => x.trade === t && x.work_state === w.value);
                      const active = t === trade && w.value === state;
                      return (
                        <td key={w.value} className="td">
                          <button onClick={() => { setTrade(t); setState(w.value); }} aria-pressed={active} className={`w-full rounded-lg border px-2 py-1.5 text-left text-[12px] font-semibold ${active ? "border-brand bg-brand-light" : "border-line hover:bg-slate-50"} ${c?.configured ? "text-green-700" : "text-danger"}`}>
                            {c?.configured ? `설정됨 v${c.version}${c.is_demo ? " (데모)" : ""}` : "기준값 미설정"}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title={`${trade} · ${WORK_STATES.find((w) => w.value === state)?.label} 기준 프로필`}>
        {rows.loading && !rows.data ? <Spinner /> : !items.length ? (
          <div>
            <Empty title="기준값이 설정되지 않아 판정할 수 없습니다." desc="이 조합의 입력은 '판단 불가'로 처리되며 정상으로 표시되지 않습니다. 다른 조합의 기준을 복사해 시작할 수 있습니다." />
            {edit && (
              <div className="mx-auto mt-2 grid max-w-xl gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <select className="input" value={cloneFrom} onChange={(e) => setCloneFrom(e.target.value)} aria-label="복사할 기준">
                  {combos.data?.filter((c) => c.configured).map((c) => <option key={c.trade + c.work_state} value={`${c.trade}|${c.work_state}`}>{c.trade} / {c.work_state_label}에서 복사</option>)}
                </select>
                <input className="input" placeholder="변경 사유 (필수)" value={cloneReason} onChange={(e) => setCloneReason(e.target.value)} aria-label="변경 사유" />
                <button className="btn-primary" onClick={clone}>기준 생성</button>
              </div>
            )}
            {msg && <div className="mt-3"><Notice tone={msg.tone}>{msg.t}</Notice></div>}
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px]">
                <thead><tr>{["센서 위치", "변수", "정상 최소", "정상 최대", "단위", "버전", "마지막 변경", ""].map((h, i) => <th key={i} className="th">{h}</th>)}</tr></thead>
                <tbody>
                  {PLACEMENTS.flatMap((p) => AXES.map((a) => items.find((r) => r.placement === p && r.axis === a)).filter(Boolean).map((r: any, i) => {
                    const d = draft[r.id] || { min: String(r.min_value), max: String(r.max_value) };
                    const dirty = draft[r.id] && (Number(d.min) !== r.min_value || Number(d.max) !== r.max_value);
                    return (
                      <tr key={r.id} className={dirty ? "bg-amber-50" : ""}>
                        <td className="td">{r.axis === "ax" ? PLACEMENT_LABEL[r.placement] : ""}</td>
                        <td className="td font-semibold">{r.axis}</td>
                        <td className="td"><input className="input tnum !min-h-[36px] w-24" inputMode="decimal" disabled={!edit} value={d.min} onChange={(e) => setDraft({ ...draft, [r.id]: { ...d, min: e.target.value } })} aria-label={`${PLACEMENT_LABEL[r.placement]} ${r.axis} 정상 최소`} /></td>
                        <td className="td"><input className="input tnum !min-h-[36px] w-24" inputMode="decimal" disabled={!edit} value={d.max} onChange={(e) => setDraft({ ...draft, [r.id]: { ...d, max: e.target.value } })} aria-label={`${PLACEMENT_LABEL[r.placement]} ${r.axis} 정상 최대`} /></td>
                        <td className="td">{AXIS_UNIT[r.axis]}</td>
                        <td className="td tnum">v{r.version}{r.is_demo ? " 데모" : ""}</td>
                        <td className="td text-[11px] text-muted">{r.is_demo ? "데모 초기값" : fmt(r.updated_at)}</td>
                        <td className="td"><button className="text-[12px] font-semibold text-brand" onClick={() => showHist(r.id)}>이력</button></td>
                      </tr>
                    );
                  }))}
                </tbody>
              </table>
            </div>
            {hist && (
              <div className="mt-3 rounded-lg border border-line p-3 text-[12.5px]">
                <b className="text-navy">변경 이력</b>
                {hist.items.length === 0 ? <p className="text-muted">변경 이력이 없습니다(초기값).</p> : hist.items.map((h) => <div key={h.id} className="mt-1"><span className="tnum">{fmt(h.ts)}</span> v{h.version} · {h.old_min}~{h.old_max} → {h.new_min}~{h.new_max} · {h.actor} · 사유: {h.reason}</div>)}
              </div>
            )}
            {edit ? (
              <div className="mt-4 grid gap-2 md:grid-cols-[1fr_auto]">
                <div>
                  <label className="label" htmlFor="reason">변경 사유 (필수)</label>
                  <input id="reason" className={`input ${errs.reason ? "input-err" : ""}`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="예: 현장 시험 보행 데이터를 반영" />
                  <FieldError msg={errs.reason} />
                  {(errs.min_value || errs.max_value) && <FieldError msg={errs.min_value || errs.max_value} />}
                </div>
                <button className="btn-primary self-end" disabled={!changed.length} onClick={save}>변경 {changed.length}건 저장</button>
              </div>
            ) : <p className="mt-3 text-xs text-muted">기준 변경은 안전관리자 또는 시스템 관리자만 할 수 있습니다.</p>}
            {msg && <div className="mt-3"><Notice tone={msg.tone}>{msg.t}</Notice></div>}
          </>
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- 경보 임계값
function AlertsTab() {
  const { can } = useAuth();
  const s = useSettings();
  const [f, setF] = useState<any>(null);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (s.data && !f) setF(s.data.settings.thresholds);
  }, [s.data, f]);
  if (!f) return <Spinner />;
  const edit = can("settings.alerts");
  async function save() {
    setErrs({});
    setMsg(null);
    try {
      await patchSettings({ thresholds: f });
      setMsg("저장했습니다.");
      s.reload();
    } catch (e: any) {
      setErrs(e.fields || {});
      setMsg(e.message);
    }
  }
  const F = ({ k, l, h }: { k: string; l: string; h?: string }) => (
    <div>
      <label className="label" htmlFor={k}>{l}</label>
      <input id={k} className={`input tnum ${errs[k] ? "input-err" : ""}`} inputMode="decimal" disabled={!edit} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
      {h && <p className="mt-0.5 text-[11px] text-muted">{h}</p>}
      <FieldError msg={errs[k]} />
    </div>
  );
  return (
    <Card title="경보 임계값 및 지속성 조건">
      <Notice tone="warn">아래 수치는 검증되지 않은 시연 설정입니다. 현장 실증에서 조정해야 하며 정확도를 보증하지 않습니다.</Notice>
      <div className="mt-3 grid gap-3 md:grid-cols-3">
        <F k="caution_score" l="주의 시작 점수" h="기본 40 (40 미만 정상 범위)" />
        <F k="warning_score" l="사전 경고 시작 점수" h="기본 60" />
        <F k="priority_score" l="우선 확인 시작 점수" h="기본 80" />
        <F k="persistence_n" l="연속 이탈 샘플 수(지속성)" h="기본 3: 60점 이상 또는 기준 이탈이 연속 3회면 사전 경고" />
        <F k="impact_acc" l="충격 수준 가속도 크기(m/s²)" h="이 값 이상이 한 번 관측되면 이후 정지를 확인합니다" />
        <F k="still_samples" l="충격 후 정지 확인 샘플 수" h="기본 3: 연속 정지 시 긴급 의심" />
      </div>
      {edit && <button className="btn-primary mt-4" onClick={save}>저장</button>}
      {msg && <div className="mt-3"><Notice>{msg}</Notice></div>}
    </Card>
  );
}

function RecipientsTab() {
  const { can } = useAuth();
  const s = useSettings();
  const [f, setF] = useState<any>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (s.data && !f) setF({ primary: s.data.settings.recipients.primary, backup: s.data.settings.recipients.backup, retention: s.data.settings.retention_days, stale: s.data.settings.stale_after_sec });
  }, [s.data, f]);
  if (!f) return <Spinner />;
  const edit = can("settings.alerts");
  async function save() {
    try {
      await patchSettings({ recipients: { primary: f.primary, backup: f.backup }, retention_days: f.retention, stale_after_sec: f.stale });
      setMsg("저장했습니다.");
      s.reload();
    } catch (e: any) {
      setMsg(e.message);
    }
  }
  return (
    <Card title="경보 수신자 · 데이터 보존 · 최신성 기준">
      <div className="grid gap-3 md:grid-cols-2">
        <div><label className="label" htmlFor="p">1차 수신 (담당 안전관리자)</label><input id="p" className="input" disabled={!edit} value={f.primary} onChange={(e) => setF({ ...f, primary: e.target.value })} /></div>
        <div><label className="label" htmlFor="b">미접수 시 재알림 대상 (대체 담당자)</label><input id="b" className="input" disabled={!edit} value={f.backup} onChange={(e) => setF({ ...f, backup: e.target.value })} /></div>
        <div><label className="label" htmlFor="r">원시 데이터 보존기간(일)</label><input id="r" className="input tnum" inputMode="numeric" disabled={!edit} value={f.retention} onChange={(e) => setF({ ...f, retention: e.target.value })} /><p className="mt-0.5 text-[11px] text-muted">기본 30일은 제안값이며 법적 기준이 아닙니다. 현장 정책과 법률 검토 후 확정하며, 사고 관련 보존 의무는 별도로 적용됩니다.</p></div>
        <div><label className="label" htmlFor="st">최신 데이터 기준(초)</label><input id="st" className="input tnum" inputMode="numeric" disabled={!edit} value={f.stale} onChange={(e) => setF({ ...f, stale: e.target.value })} /><p className="mt-0.5 text-[11px] text-muted">마지막 수신이 이보다 오래되면 '판단 불가(최신 데이터 아님)'로 표시합니다.</p></div>
      </div>
      {edit && <button className="btn-primary mt-4" onClick={save}>저장</button>}
      {msg && <div className="mt-3"><Notice>{msg}</Notice></div>}
      <div className="mt-4"><Notice>데이터 백업·복구 절차는 README의 '백업과 복구' 항목에 문서화되어 있습니다. 웹앱은 독립적인 현장 비상대응 체계를 대체하지 않습니다.</Notice></div>
    </Card>
  );
}

function MappingTab() {
  const w = useData<any[]>("/api/workers", { poll: 60000 });
  if (w.loading && !w.data) return <Spinner />;
  return (
    <Card title="작업자 · 공종 · 센서 매핑">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px]">
          <thead><tr>{["작업자", "공종", "담당 구역", "작업복 상체 센서", "왼쪽 안전화 센서", "오른쪽 안전화 센서", "출처"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>
            {(w.data || []).map((x) => (
              <tr key={x.id}>
                <td className="td font-semibold">{x.alias}</td><td className="td">{x.trade}</td><td className="td">{x.zone_name}</td>
                {PLACEMENTS.map((p) => { const s = x.sensors.find((y: any) => y.placement === p); return <td key={p} className="td tnum text-[12px]">{s?.id} <span className="text-muted">({s?.connection === "connected" ? "연결" : "끊김"})</span></td>; })}
                <td className="td text-[12px]">{x.sensors[0]?.source_label}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted">모든 센서는 가상 센서입니다. 실제 BLE 센서 등록·매핑은 현장 실증 단계(P1)에서 제공합니다.</p>
    </Card>
  );
}

function UsersTab() {
  const { can } = useAuth();
  const u = useData<any[]>("/api/users", { poll: 120000 });
  const a = useData<any[]>(can("audit.read") ? "/api/audit-logs" : null, { poll: 15000 });
  const ROLE: Record<string, string> = { site_manager: "현장소장", safety_manager: "안전관리자", worker: "작업자", admin: "시스템 관리자" };
  return (
    <div className="space-y-4">
      <Card title="사용자 및 권한">
        {u.loading && !u.data ? <Spinner /> : (
          <table className="w-full"><thead><tr>{["이름", "아이디", "역할", "연결 작업자"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
            <tbody>{(u.data || []).map((x) => <tr key={x.id}><td className="td">{x.display_name}</td><td className="td">{x.username}</td><td className="td">{ROLE[x.role]}</td><td className="td">{x.worker_id || "-"}</td></tr>)}</tbody></table>
        )}
        <p className="mt-2 text-xs text-muted">권한은 서버에서 역할별로 검사하며 현장 단위로 데이터가 격리됩니다.</p>
      </Card>
      <Card title="감사로그 (최근 100건)">
        {!can("audit.read") ? <p className="text-sm text-muted">감사로그는 안전관리자와 시스템 관리자만 볼 수 있습니다.</p> : a.loading && !a.data ? <Spinner /> : (
          <div className="max-h-[420px] overflow-auto">
            <table className="w-full min-w-[560px]"><thead><tr>{["시각(KST)", "수행자", "행위", "대상", "상세"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
              <tbody>{(a.data || []).map((x) => <tr key={x.id}><td className="td tnum">{fmt(x.ts)}</td><td className="td">{x.actor_name}</td><td className="td font-semibold">{x.action}</td><td className="td">{x.entity} {x.entity_id}</td><td className="td max-w-[260px] truncate text-[11px] text-muted" title={JSON.stringify(x.detail)}>{x.detail ? JSON.stringify(x.detail) : ""}</td></tr>)}</tbody></table>
          </div>
        )}
      </Card>
    </div>
  );
}

function PrivacyTab() {
  return (
    <Card title="개인정보 안내 및 운영 원칙">
      <dl className="grid gap-3 text-sm md:grid-cols-2">
        <div><dt className="font-semibold text-navy">수집 목적</dt><dd className="mt-0.5">작업자 움직임에서 관측되는 위험징후를 조기에 확인하고 현장 확인·조치를 지원하기 위한 목적입니다.</dd></div>
        <div><dt className="font-semibold text-navy">수집 항목</dt><dd className="mt-0.5">작업자 ID 또는 가명, 공종·작업 상태, 센서 3개의 6축 값(ax, ay, az, gx, gy, gz), 구역 등록 위치, 경보·확인·조치 기록. 실명은 사용하지 않습니다.</dd></div>
        <div><dt className="font-semibold text-navy">보존기간</dt><dd className="mt-0.5">원시 데이터 기본 30일은 제안값이며 현장 정책과 법률 검토 후 확정합니다. 사고 관련 보존 의무는 별도로 적용합니다.</dd></div>
        <div><dt className="font-semibold text-navy">열람·정정</dt><dd className="mt-0.5">작업자는 본인 상태와 확인 이력을 '내 화면'에서 볼 수 있으며, 정정 요청은 담당 안전관리자를 통해 접수하는 절차를 마련해야 합니다(운영 단계 확정).</dd></div>
        <div className="md:col-span-2"><dt className="font-semibold text-navy">운영 원칙</dt><dd className="mt-0.5">수집된 데이터를 작업자 평가·징계·생산성 감시 목적으로 전용하지 않습니다. 법정 안전관리자 배치와 필수 점검을 대체하지 않으며, 사고 원인 확정·의료 진단·모든 사고 예방을 보장하지 않습니다.</dd></div>
        <div className="md:col-span-2"><dt className="font-semibold text-navy">데이터 출처</dt><dd className="mt-0.5">이 데모의 모든 센서 데이터는 수동 입력 또는 시뮬레이션이며 실제 센서 측정값이 아닙니다. 전송 구간 보호(TLS)와 비밀번호 안전 저장은 배포 단계 설정을 따릅니다.</dd></div>
      </dl>
    </Card>
  );
}
