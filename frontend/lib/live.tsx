"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { API_BASE, api, getToken, ApiError } from "./api";
import { useAuth } from "./auth";
import { DEMO, demoDrain, demoSubscribe } from "./demo";

export type Toast = { id: number; text: string; severity: string; href?: string };
type Live = {
  connected: boolean;
  tick: number;
  toasts: Toast[];
  dismiss: (id: number) => void;
  soundOn: boolean;
  soundBlocked: boolean;
  toggleSound: () => void;
  lastEventAt: number;
};

const LiveCtx = createContext<Live>({ connected: false, tick: 0, toasts: [], dismiss: () => {}, soundOn: false, soundBlocked: false, toggleSound: () => {}, lastEventAt: 0 });
export const useLive = () => useContext(LiveCtx);

const SEV_KO: Record<string, string> = { caution: "주의", warning: "사전 경고", priority: "우선 확인", emergency: "긴급 의심", disconnected: "연결 끊김" };

export function LiveProvider({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  const [connected, setConnected] = useState(false);
  const [tick, setTick] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [soundOn, setSoundOn] = useState(false);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [lastEventAt, setLastEventAt] = useState(0);
  const audio = useRef<AudioContext | null>(null);
  const soundRef = useRef(false);
  const timer = useRef<any>(null);
  const seq = useRef(1);

  useEffect(() => {
    const v = typeof window !== "undefined" && window.localStorage.getItem("sa_sound") === "1";
    setSoundOn(v);
    soundRef.current = v;
  }, []);

  const beep = useCallback((severity: string) => {
    if (!soundRef.current) return;
    try {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      if (!audio.current) audio.current = new AC();
      const ctx = audio.current!;
      if (ctx.state === "suspended") ctx.resume();
      const n = severity === "emergency" ? 3 : 2;
      const f = severity === "emergency" ? 1040 : 760;
      for (let i = 0; i < n; i++) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.frequency.value = f;
        g.gain.value = 0.08;
        o.connect(g);
        g.connect(ctx.destination);
        const t = ctx.currentTime + i * 0.35;
        o.start(t);
        o.stop(t + 0.22);
      }
      setSoundBlocked(ctx.state !== "running" && ctx.state !== "suspended" ? true : false);
    } catch {
      setSoundBlocked(true);
    }
  }, []);

  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    soundRef.current = next;
    window.localStorage.setItem("sa_sound", next ? "1" : "0");
    if (next) {
      // 브라우저는 사용자 조작 이후에만 소리 재생을 허용한다.
      try {
        const AC = window.AudioContext || (window as any).webkitAudioContext;
        if (!audio.current) audio.current = new AC();
        audio.current!.resume();
        setSoundBlocked(false);
        beep("warning");
      } catch {
        setSoundBlocked(true);
      }
    }
  };

  const dismiss = (id: number) => setToasts((t) => t.filter((x) => x.id !== id));

  useEffect(() => {
    if (!me) return;
    const token = getToken();
    if (!token) return;
    const onEvent = (evt: any) => {
      if (evt.type === "ready") {
        setConnected(true);
        return;
      }
      setLastEventAt(Date.now());
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setTick((t) => t + 1), DEMO ? 1500 : 250);
      if (evt.type === "alert" && ["created", "escalated", "renotify", "worker_response", "check_request"].includes(evt.event)) {
        const sev = evt.severity || "caution";
        let text = "";
        if (evt.event === "worker_response") text = "작업자가 응답했습니다. (경보는 관리자 조치 전까지 유지됩니다)";
        else if (evt.event === "check_request") text = "안전관리자가 확인을 요청했습니다. 안전한 장소에서 상태를 확인해 주세요.";
        else if (evt.event === "renotify") text = `[재알림] ${evt.alert_id} 미접수 경보 — 대체 담당자 확인 필요`;
        else text = `${evt.title || "새 경보"} · ${evt.kind === "sos" ? "SOS 긴급 요청" : SEV_KO[sev] || sev}${evt.event === "escalated" ? " (심각도 상승)" : ""}`;
        const id = seq.current++;
        setToasts((t) => [...t.slice(-3), { id, text, severity: sev, href: me.role === "worker" ? "/my" : "/alerts" }]);
        if (sev !== "emergency") setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 12000);
        if (evt.event !== "worker_response") beep(sev);
      }
    };

    let es: EventSource | null = null;
    let poller: any = null;
    if (DEMO) {
      // 데모 모드: 서버 전송 이벤트(SSE) 대신 브라우저 안 백엔드의 이벤트 큐를 1초마다 읽는다.
      let alive = true;
      demoSubscribe(me.site_id, me.role, me.worker_id)
        .then(() => {
          if (!alive) return;
          setConnected(true);
          poller = setInterval(async () => {
            try {
              const evts = await demoDrain();
              for (const e of evts) onEvent(e);
            } catch {
              /* 다음 주기에 재시도 */
            }
          }, 1000);
        })
        .catch(() => setConnected(false));
      return () => {
        alive = false;
        if (poller) clearInterval(poller);
        setConnected(false);
      };
    }
    try {
      es = new EventSource(`${API_BASE}/api/live?token=${encodeURIComponent(token)}`);
    } catch {
      setConnected(false);
      return;
    }
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    es.onmessage = (m) => {
      try {
        onEvent(JSON.parse(m.data));
      } catch {
        /* 형식 오류 무시 */
      }
    };

    return () => {
      es?.close();
      setConnected(false);
    };
  }, [me?.id, beep]);

  return <LiveCtx.Provider value={{ connected, tick, toasts, dismiss, soundOn, soundBlocked, toggleSound, lastEventAt }}>{children}</LiveCtx.Provider>;
}

// 서버 데이터를 불러오고, 실시간 이벤트와 주기적 갱신으로 최신 상태를 유지한다.
export function useData<T = any>(path: string | null, opts: { poll?: number } = {}) {
  const { tick } = useLive();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const reqId = useRef(0);

  const load = useCallback(
    async (silent = false) => {
      if (!path) return;
      const id = ++reqId.current;
      if (!silent) setLoading(true);
      try {
        const d = await api<T>(path);
        if (id !== reqId.current) return;
        setData(d);
        setError(null);
        setUpdatedAt(new Date().toISOString());
      } catch (e: any) {
        if (id !== reqId.current) return;
        setError(e);
      }
      if (id === reqId.current) setLoading(false);
    },
    [path]
  );

  useEffect(() => {
    setData(null);
    load(false);
  }, [load]);
  useEffect(() => {
    if (tick > 0) load(true);
  }, [tick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = setInterval(() => load(true), opts.poll ?? 20000);
    return () => clearInterval(t);
  }, [load, opts.poll]);

  return { data, error, loading, reload: () => load(false), setData, updatedAt };
}
