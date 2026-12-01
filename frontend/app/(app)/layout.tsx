"use client";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Shell } from "@/components/Shell";
import { useAuth } from "@/lib/auth";
import { Empty } from "@/components/ui";

const ROUTE_PERM: [string, string][] = [
  ["/dashboard", "dashboard"],
  ["/prevention", "prevention"],
  ["/workers", "workers"],
  ["/alerts", "alerts.read"],
  ["/learning", "learning.read"],
  ["/analytics", "analytics"],
  ["/settings", "settings.read"],
  ["/my", "self"],
];

function Guard({ children }: { children: ReactNode }) {
  const { me, can } = useAuth();
  const path = usePathname();
  const rule = ROUTE_PERM.find(([p]) => path === p || path.startsWith(p + "/"));
  if (me && rule && !can(rule[1])) {
    return <Empty title="이 화면에 접근할 권한이 없습니다." desc={`현재 역할(${me.role_label})에는 허용되지 않은 화면입니다. 권한은 서버에서도 검사합니다.`} />;
  }
  return <>{children}</>;
}

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <Shell>
      <Guard>{children}</Guard>
    </Shell>
  );
}
