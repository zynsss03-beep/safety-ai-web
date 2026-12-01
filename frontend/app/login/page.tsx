"use client";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ShieldCheck } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { FieldError, Notice, SimBadge } from "@/components/ui";

const DEMO = [
  { u: "manager", label: "현장소장", desc: "현황·통계 열람" },
  { u: "safety1", label: "안전관리자 A", desc: "경보 접수·조치, 수동 입력" },
  { u: "worker1", label: "작업자 005", desc: "본인 상태·확인 요청·SOS" },
  { u: "admin", label: "시스템 관리자", desc: "기준·설정·감사로그" },
  { u: "safety_b", label: "B현장 안전관리자", desc: "다른 현장(데이터 격리 확인용)" },
];

export default function LoginPage() {
  const { login } = useAuth();
  const router = useRouter();
  const [username, setU] = useState("");
  const [password, setP] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!username.trim() || !password) {
      setErr("아이디와 비밀번호를 모두 입력해 주세요.");
      return;
    }
    setBusy(true);
    try {
      const me = await login(username, password);
      router.replace(me.role === "worker" ? "/my" : "/dashboard");
    } catch (e: any) {
      setErr(e.message);
    }
    setBusy(false);
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas p-4">
      <div className="grid w-full max-w-4xl gap-4 md:grid-cols-2">
        <div className="rounded-card bg-navy p-8 text-white">
          <ShieldCheck size={36} aria-hidden />
          <h1 className="mt-4 text-2xl font-bold leading-snug">건설현장 웨어러블 AI<br />예방형 안전관리</h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-300">작업복 상체와 좌우 안전화의 IMU 3개 신호를 정상 기준과 비교해 위험징후를 조기에 확인하고, 현장 확인과 조치 이력을 남기는 공모전 MVP입니다.</p>
          <ul className="mt-5 space-y-1.5 text-[13px] text-slate-300">
            <li>· 점수는 사고 발생 확률이 아닌 기준 이탈 정도입니다.</li>
            <li>· 실제 센서 없이 수동 입력·시나리오로 시연합니다.</li>
            <li>· 법정 안전관리를 대체하지 않습니다.</li>
          </ul>
        </div>
        <div className="card p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-bold text-navy">로그인</h2>
            <SimBadge />
          </div>
          <form onSubmit={submit} noValidate>
            <label className="label" htmlFor="username">아이디</label>
            <input id="username" className="input" value={username} onChange={(e) => setU(e.target.value)} autoComplete="username" />
            <label className="label mt-3" htmlFor="password">비밀번호</label>
            <input id="password" type="password" className="input" value={password} onChange={(e) => setP(e.target.value)} autoComplete="current-password" />
            <FieldError msg={err || undefined} />
            <button className="btn-primary mt-4 w-full" disabled={busy}>{busy ? "확인 중..." : "로그인"}</button>
          </form>
          <div className="mt-5">
            <Notice>
              <b>데모 계정</b>(비밀번호 모두 <code>demo1234</code>). 아래 계정을 누르면 아이디가 입력됩니다.
            </Notice>
            <div className="mt-2 grid gap-1.5">
              {DEMO.map((d) => (
                <button key={d.u} type="button" className="btn-secondary justify-between text-left" onClick={() => { setU(d.u); setP("demo1234"); }}>
                  <span>{d.label} <span className="font-normal text-muted">({d.u})</span></span>
                  <span className="text-[11px] font-normal text-muted">{d.desc}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
