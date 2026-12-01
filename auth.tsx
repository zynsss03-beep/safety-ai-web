"use client";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, getToken, setToken } from "./api";

export type Me = {
  id: string;
  username: string;
  display_name: string;
  role: "site_manager" | "safety_manager" | "worker" | "admin";
  role_label: string;
  site_id: string;
  worker_id: string | null;
  permissions: string[];
  data_mode: string;
  site: { id: string; name: string; timezone: string };
};

type Ctx = {
  me: Me | null;
  loading: boolean;
  login: (u: string, p: string) => Promise<Me>;
  logout: () => void;
  refresh: () => Promise<void>;
  can: (perm: string) => boolean;
};

const AuthCtx = createContext<Ctx>(null as any);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!getToken()) {
      setMe(null);
      setLoading(false);
      return;
    }
    try {
      setMe(await api<Me>("/api/me"));
    } catch {
      setMe(null);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const login = async (username: string, password: string) => {
    const r = await api<{ token: string; user: Me }>("/api/auth/login", { method: "POST", body: { username, password } });
    setToken(r.token);
    setMe(r.user);
    return r.user;
  };
  const logout = () => {
    setToken(null);
    setMe(null);
    window.location.href = (process.env.NEXT_PUBLIC_BASE_PATH || "") + "/login";
  };
  const can = (perm: string) => !!me?.permissions.includes(perm);

  return <AuthCtx.Provider value={{ me, loading, login, logout, refresh, can }}>{children}</AuthCtx.Provider>;
}
