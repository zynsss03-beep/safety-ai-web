"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Bell, BarChart3, Database, FileWarning, LayoutDashboard, LogOut, Menu, Radio, Settings, ShieldCheck, Users, Volume2, VolumeX, X, Activity, UserRound, WifiOff } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { LiveProvider, useData, useLive } from "@/lib/live";
import { fmt } from "@/lib/format";
import { SimBadge, Spinner } from "./ui";

const MENU = [
  { href: "/dashboard", label: "대시보드", perm: "dashboard", icon: LayoutDashboard },
  { href: "/prevention", label: "예방 모니터링", perm: "prevention", icon: Activity },
  { href: "/workers", label: "작업자 관리", perm: "workers", icon: Users },
  { href: "/alerts", label: "경보 관리", perm: "alerts.read", icon: FileWarning },
  { href: "/learning", label: "데이터·학습 관리", perm: "learning.read", icon: Database },
  { href: "/analytics", label: "통계", perm: "analytics", icon: BarChart3 },
  { href: "/settings", label: "설정", perm: "settings.read", icon: Settings },
  { href: "/my", label: "내 화면", perm: "self", icon: UserRound },
];

function ShellInner({ children }: { children: ReactNode }) {
  const { me, logout, can } = useAuth();
  const path = usePathname();
  const [drawer, setDrawer] = useState(false);
  const { connected, toasts, dismiss, soundOn, soundBlocked, toggleSound, tick } = useLive();
  const notif = useData<any>(me && me.role !== "worker" ? "/api/notifications" : null, { poll: 30000 });
  const menu = MENU.filter((m) => can(m.perm));
  const open = notif.data?.open_alerts ?? 0;
  const [now, setNow] = useState(new Date().toISOString());
  useEffect(() => setNow(new Date().toISOString()), [tick]);
  useEffect(() => setDrawer(false), [path]);

  const modeLabel = me?.data_mode === "manual" ? "수동 입력(시뮬레이션)" : me?.data_mode === "scenario" ? "시나리오 재생(시뮬레이션)" : "실제 센서";
  const isActive = (h: string) => path === h || path.startsWith(h + "/");

  const NavList = (
    <nav aria-label="주 메뉴" className="flex flex-col gap-1">
      {menu.map((m) => {
        const I = m.icon;
        return (
          <Link key={m.href} href={m.href} className={`flex min-h-[44px] items-center gap-3 rounded-lg px-3 text-[14px] font-medium ${isActive(m.href) ? "bg-white/15 text-white" : "text-slate-300 hover:bg-white/10"}`} aria-current={isActive(m.href) ? "page" : undefined}>
            <I size={18} aria-hidden /> {m.label}
            {m.href === "/alerts" && open > 0 && <span className="ml-auto rounded-full bg-danger px-2 py-0.5 text-[11px] font-bold text-white tnum">{open}</span>}
          </Link>
        );
      })}
    </nav>
  );

  const mobileTabs = menu.filter((m) => ["/dashboard", "/alerts", "/workers", "/my"].includes(m.href)).slice(0, 3);

  return (
    <div className="min-h-screen lg:pl-60">
      {/* 데스크톱 사이드바 */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col bg-navy p-3 lg:flex">
        <div className="flex items-center gap-2 px-2 py-3 text-white">
          <ShieldCheck size={24} aria-hidden />
          <div>
            <div className="text-[15px] font-bold leading-tight">웨어러블 AI</div>
            <div className="text-[11px] text-slate-300">예방형 안전관리 (서비스명 미정)</div>
          </div>
        </div>
        <div className="mx-2 mb-3 rounded-lg bg-white/10 px-3 py-2 text-[12px] text-slate-200">
          <div className="text-[11px] text-slate-400">현장</div>
          <div className="font-semibold leading-snug">{me?.site?.name}</div>
        </div>
        {NavList}
        <div className="mt-auto rounded-lg bg-white/5 p-3 text-[11px] leading-relaxed text-slate-300">
          법정 안전관리자 배치와 필수 점검을 대체하지 않습니다. 위험징후 탐지는 사고 발생을 예측·보증하지 않습니다.
        </div>
      </aside>

      {/* 모바일 드로어 */}
      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="메뉴">
          <div className="absolute inset-0 bg-black/40" onClick={() => setDrawer(false)} />
          <div className="absolute inset-y-0 left-0 w-72 bg-navy p-3">
            <button className="mb-2 ml-auto flex h-10 w-10 items-center justify-center text-white" onClick={() => setDrawer(false)} aria-label="메뉴 닫기">
              <X />
            </button>
            {NavList}
            <button onClick={logout} className="mt-4 flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3 text-slate-300 hover:bg-white/10">
              <LogOut size={18} /> 로그아웃
            </button>
          </div>
        </div>
      )}

      {/* 헤더 */}
      <header className="sticky top-0 z-20 border-b border-line bg-white/95 backdrop-blur">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 md:px-6">
          <button className="flex h-10 w-10 items-center justify-center rounded-lg border border-line lg:hidden" onClick={() => setDrawer(true)} aria-label="메뉴 열기">
            <Menu size={20} />
          </button>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-bold text-navy md:text-sm">{me?.site?.name}</div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
              <span>데이터 모드</span>
              <SimBadge text={modeLabel} />
              <span className="tnum">마지막 갱신 {fmt(now)}</span>
            </div>
          </div>
          <span className={`hidden items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold sm:inline-flex ${connected ? "bg-green-50 text-green-700" : "bg-slate-100 text-slate-600"}`} title="실시간 연결 상태">
            {connected ? <Radio size={12} aria-hidden /> : <WifiOff size={12} aria-hidden />}
            {connected ? "실시간 연결됨" : "실시간 연결 끊김(주기 갱신)"}
          </span>
          <button className="btn-secondary btn-sm" onClick={toggleSound} aria-pressed={soundOn} title="경보 소리 알림. 브라우저 정책상 켜기 버튼을 누른 뒤에만 재생됩니다.">
            {soundOn ? <Volume2 size={15} aria-hidden /> : <VolumeX size={15} aria-hidden />}
            <span className="hidden sm:inline">{soundOn ? "소리 켜짐" : "소리 꺼짐"}</span>
          </button>
          {me?.role !== "worker" && (
            <Link href="/alerts" className="btn-secondary btn-sm relative" aria-label={`미처리 경보 ${open}건`}>
              <Bell size={15} aria-hidden />
              <span className="tnum">{open}</span>
            </Link>
          )}
          <div className="hidden text-right text-[12px] leading-tight md:block">
            <div className="font-semibold text-navy">{me?.display_name}</div>
            <div className="text-muted">{me?.role_label}</div>
          </div>
          <button className="btn-secondary btn-sm hidden lg:inline-flex" onClick={logout}>
            <LogOut size={14} aria-hidden /> 로그아웃
          </button>
        </div>
        {soundBlocked && <div className="bg-amber-50 px-6 py-1 text-xs text-amber-900">브라우저 정책 또는 백그라운드 제한으로 소리가 재생되지 않을 수 있습니다. 화면 알림과 경보 기록은 항상 남습니다.</div>}
      </header>

      {/* 토스트 알림 (소리와 별도로 화면에도 남긴다) */}
      <div className="pointer-events-none fixed right-3 top-16 z-50 flex w-[min(92vw,380px)] flex-col gap-2" aria-live="assertive">
        {toasts.map((t) => (
          <div key={t.id} className={`pointer-events-auto rounded-lg border p-3 text-sm shadow-lg ${t.severity === "emergency" ? "border-red-900 bg-red-900 text-white" : t.severity === "caution" ? "border-amber-300 bg-amber-50 text-amber-900" : "border-red-300 bg-red-50 text-red-900"}`} role="alert">
            <div className="flex items-start gap-2">
              <Bell size={16} className="mt-0.5 shrink-0" aria-hidden />
              <div className="flex-1">
                <div className="font-semibold">{t.text}</div>
                {t.href && (
                  <Link href={t.href} className="mt-1 inline-block text-xs underline" onClick={() => dismiss(t.id)}>
                    확인하러 가기
                  </Link>
                )}
              </div>
              <button onClick={() => dismiss(t.id)} aria-label="알림 닫기">
                <X size={16} />
              </button>
            </div>
          </div>
        ))}
      </div>

      <main className="px-3 pb-24 pt-4 md:px-6 lg:pb-10">{children}</main>

      {/* 모바일 하단 탭 */}
      <nav className="fixed inset-x-0 bottom-0 z-30 grid border-t border-line bg-white lg:hidden" style={{ gridTemplateColumns: `repeat(${mobileTabs.length + 1}, minmax(0, 1fr))` }} aria-label="하단 메뉴">
        {mobileTabs.map((m) => {
          const I = m.icon;
          return (
            <Link key={m.href} href={m.href} className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${isActive(m.href) ? "text-brand" : "text-muted"}`}>
              <I size={20} aria-hidden />
              {m.label}
            </Link>
          );
        })}
        <button className="flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-muted" onClick={() => setDrawer(true)}>
          <Menu size={20} aria-hidden /> 더보기
        </button>
      </nav>
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (!loading && !me) router.replace("/login");
  }, [loading, me, router]);
  if (loading || !me) return <Spinner text="로그인 정보를 확인하는 중입니다..." />;
  return (
    <LiveProvider>
      <ShellInner>{children}</ShellInner>
    </LiveProvider>
  );
}
