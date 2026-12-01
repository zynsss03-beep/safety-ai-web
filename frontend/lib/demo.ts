// GitHub Pages 데모 모드: 백엔드(FastAPI)를 서버 없이 브라우저 안(Pyodide, 웹 워커)에서 실행한다.
// NEXT_PUBLIC_DEMO=1 로 빌드했을 때만 사용된다. (일반 실행에서는 이 파일이 호출되지 않는다.)
export const DEMO = process.env.NEXT_PUBLIC_DEMO === "1";
const BASE = process.env.NEXT_PUBLIC_BASE_PATH || "";

export type DemoStatus = { phase: "idle" | "loading" | "ready" | "error"; text: string };
let status: DemoStatus = { phase: "idle", text: "" };
const listeners = new Set<(s: DemoStatus) => void>();
const setStatus = (s: DemoStatus) => {
  status = s;
  listeners.forEach((l) => l(s));
};
export const getDemoStatus = () => status;
export const onDemoStatus = (l: (s: DemoStatus) => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

let worker: Worker | null = null;
let ready: Promise<void> | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();

export function bootDemo(): Promise<void> {
  if (ready) return ready;
  setStatus({ phase: "loading", text: "데모 엔진을 시작하는 중..." });
  ready = new Promise<void>((resolve, reject) => {
    try {
      worker = new Worker(`${BASE}/demo/worker.js`);
    } catch (e: any) {
      setStatus({ phase: "error", text: "웹 워커를 시작하지 못했습니다." });
      reject(e);
      return;
    }
    worker.onmessage = (e: MessageEvent) => {
      const m = e.data;
      if (m.type === "status") setStatus({ phase: m.text === "준비 완료" ? "ready" : "loading", text: m.text });
      else if (m.type === "ready") {
        setStatus({ phase: "ready", text: "준비 완료" });
        resolve();
      } else if (m.type === "error") {
        setStatus({ phase: "error", text: `데모 엔진 오류: ${m.text}` });
        reject(new Error(m.text));
      } else if (m.type === "res") {
        const p = pending.get(m.id);
        if (!p) return;
        pending.delete(m.id);
        if (m.error) p.reject(new Error(m.error));
        else p.resolve(m.result);
      }
    };
    worker.onerror = () => {
      setStatus({ phase: "error", text: "데모 엔진 실행 중 오류가 발생했습니다." });
    };
    worker.postMessage({ type: "init", base: `${BASE}/demo` });
  });
  ready.catch(() => {});
  return ready;
}

async function call(msg: any): Promise<any> {
  await bootDemo();
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    worker!.postMessage({ ...msg, id });
  });
}

export async function demoRequest(method: string, path: string, token: string | null, body: any): Promise<{ status: number; data: any }> {
  const r = await call({ type: "req", req: { method, path, token, body: body === undefined ? null : body } });
  let data: any = null;
  try {
    data = JSON.parse(r.body);
  } catch {
    /* 본문 없음 */
  }
  return { status: r.status, data };
}

export const demoSubscribe = (site_id: string, role: string, worker_id: string | null) => call({ type: "subscribe", site_id, role, worker_id });
export const demoDrain = (): Promise<any[]> => call({ type: "drain" });
