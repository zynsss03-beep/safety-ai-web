import { DEMO, demoRequest } from "./demo";
export const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000";
const TOKEN_KEY = "sa_token";

export class ApiError extends Error {
  status: number;
  code: string;
  fields: Record<string, string>;
  constructor(status: number, message: string, code = "error", fields: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export const getToken = (): string | null => (typeof window === "undefined" ? null : window.localStorage.getItem(TOKEN_KEY));
export const setToken = (t: string | null) => {
  if (typeof window === "undefined") return;
  if (t) window.localStorage.setItem(TOKEN_KEY, t);
  else window.localStorage.removeItem(TOKEN_KEY);
};

export async function api<T = any>(path: string, opts: { method?: string; body?: any } = {}): Promise<T> {
  const token = getToken();
  let status = 0;
  let data: any = null;
  if (DEMO) {
    // GitHub Pages 데모: 브라우저 안에서 실행 중인 백엔드에 요청한다.
    try {
      const r = await demoRequest(opts.method || "GET", path, token, opts.body);
      status = r.status;
      data = r.data;
    } catch (e) {
      throw new ApiError(0, "데모 엔진을 시작하지 못했습니다. 페이지를 새로고침해 주세요.", "network");
    }
  } else {
    let res: Response;
    try {
      res = await fetch(`${API_BASE}${path}`, {
        method: opts.method || "GET",
        headers: {
          ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        cache: "no-store",
      });
    } catch (e) {
      throw new ApiError(0, "서버에 연결할 수 없습니다. 백엔드(FastAPI)가 실행 중인지 확인한 뒤 다시 시도해 주세요.", "network");
    }
    status = res.status;
    try {
      data = await res.json();
    } catch {
      /* 본문 없음 */
    }
  }
  if (status === 401 && !path.startsWith("/api/auth/")) {
    setToken(null);
    if (typeof window !== "undefined" && !/\/login\/?$/.test(window.location.pathname)) {
      window.location.href = (process.env.NEXT_PUBLIC_BASE_PATH || "") + "/login";
    }
  }
  if (status < 200 || status >= 300) {
    const err = data?.error;
    throw new ApiError(
      status,
      err?.message || (status >= 500 ? "서버 오류가 발생했습니다. 잠시 후 다시 시도해 주세요." : "요청을 처리하지 못했습니다."),
      err?.code || "error",
      err?.fields || {}
    );
  }
  return data as T;
}
