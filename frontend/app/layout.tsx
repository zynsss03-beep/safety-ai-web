import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { AuthProvider } from "@/lib/auth";
import { DemoBanner } from "@/components/DemoBanner";

export const metadata: Metadata = {
  title: "건설현장 웨어러블 AI 예방형 안전관리",
  description: "작업자 움직임 기반 위험징후 탐지 및 현장 확인 지원 웹앱 (공모전 MVP, 시뮬레이션 데이터)",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <head>
        <link rel="stylesheet" as="style" crossOrigin="anonymous" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400;500;700&display=swap" />
      </head>
      <body>
        <AuthProvider>{children}</AuthProvider>
        <DemoBanner />
      </body>
    </html>
  );
}
