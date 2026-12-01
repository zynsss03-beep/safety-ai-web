import type { ReactNode } from "react";

// 정적 내보내기(GitHub Pages 데모)에서 /workers/[id] 경로를 미리 만들기 위한 목록. 시드 데이터의 작업자 ID와 같다.
export function generateStaticParams() {
  return [
    ...Array.from({ length: 20 }, (_, i) => ({ id: `W-${String(i + 1).padStart(3, "0")}` })),
    ...Array.from({ length: 3 }, (_, i) => ({ id: `V-${String(i + 1).padStart(3, "0")}` })),
  ];
}

export default function WorkerIdLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
