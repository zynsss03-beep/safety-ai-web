"use client";
import { useEffect, useState } from "react";
import { DEMO, bootDemo, getDemoStatus, onDemoStatus, type DemoStatus } from "@/lib/demo";

// GitHub Pages 데모 전용 안내. NEXT_PUBLIC_DEMO=1 이 아니면 아무것도 그리지 않는다.
export function DemoBanner() {
  const [s, setS] = useState<DemoStatus>(getDemoStatus());
  const [open, setOpen] = useState(true);

  useEffect(() => {
    if (!DEMO) return;
    const off = onDemoStatus(setS);
    bootDemo();
    return off;
  }, []);

  if (!DEMO) return null;
  const loading = s.phase === "loading" || s.phase === "idle";
  const error = s.phase === "error";

  if (!loading && !error && !open) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed bottom-3 right-3 z-[100] max-w-[340px] rounded-lg border px-3 py-2 text-[12px] leading-snug shadow-lg ${
        error ? "border-red-300 bg-red-50 text-red-800" : loading ? "border-amber-300 bg-amber-50 text-amber-900" : "border-slate-300 bg-white text-slate-700"
      }`}
    >
      {loading && (
        <div>
          <b>데모 엔진 준비 중</b>
          <div className="mt-0.5">{s.text || "시작하는 중..."}</div>
          <div className="mt-0.5 text-[11px] opacity-80">서버 없이 브라우저 안에서 백엔드(Python)를 실행합니다. 처음 한 번만 오래 걸립니다.</div>
        </div>
      )}
      {error && (
        <div>
          <b>데모 엔진을 시작하지 못했습니다</b>
          <div className="mt-0.5">{s.text} 최신 Chrome/Edge/Safari에서 새로고침해 주세요.</div>
        </div>
      )}
      {!loading && !error && (
        <div className="flex items-start gap-2">
          <div>
            <b>GitHub Pages 데모</b> · 브라우저 안에서 FastAPI 백엔드가 실행됩니다. 새로고침하면 데이터가 처음 상태로 돌아갑니다.
          </div>
          <button type="button" className="shrink-0 rounded px-1 text-slate-500 hover:bg-slate-100" aria-label="안내 닫기" onClick={() => setOpen(false)}>
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
