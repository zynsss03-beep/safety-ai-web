"use client";
import { PLACEMENTS, PLACEMENT_LABEL, num } from "@/lib/format";
import { StatusBadge } from "./ui";

// 센서별 판정 · 이탈 변수 · 입력값 · 정상 기준 · 이탈 정도 · 기준 버전
export function SensorEvidence({ sensors }: { sensors: any }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px]">
        <thead>
          <tr>{["센서 위치", "판정", "이탈 변수", "입력값", "정상 기준", "이탈 정도", "기준 버전"].map((h) => <th key={h} className="th">{h}</th>)}</tr>
        </thead>
        <tbody>
          {PLACEMENTS.flatMap((p) => {
            const s = sensors?.[p];
            if (!s) return [];
            if (!s.deviations?.length) {
              return [
                <tr key={p}>
                  <td className="td">{PLACEMENT_LABEL[p]}</td>
                  <td className="td"><StatusBadge status={s.status} size="sm" /></td>
                  <td className="td text-muted" colSpan={4}>
                    {s.status === "normal" ? "이탈 변수 없음" : s.status === "disconnected" ? "센서 데이터 미수신" : s.state === "no_profile" ? "기준값이 설정되지 않아 판정할 수 없습니다." : "입력 누락으로 판정하지 않았습니다."}
                  </td>
                  <td className="td tnum">{s.profile_version ? `v${s.profile_version}` : "-"}</td>
                </tr>,
              ];
            }
            return s.deviations.map((v: any, i: number) => (
              <tr key={p + v.axis}>
                <td className="td">{i === 0 ? PLACEMENT_LABEL[p] : ""}</td>
                <td className="td">{i === 0 && <StatusBadge status={s.status} size="sm" />}</td>
                <td className="td font-semibold">{PLACEMENT_LABEL[p]} {v.axis}</td>
                <td className="td tnum">{num(v.value, 2)} {v.unit}</td>
                <td className="td tnum">{num(v.min, 2)} ~ {num(v.max, 2)}</td>
                <td className="td tnum text-danger">{v.direction === "high" ? "상한 초과 +" : "하한 미달 −"}{num(v.excess, 2)} {v.unit}</td>
                <td className="td tnum">v{s.profile_version}</td>
              </tr>
            ));
          })}
        </tbody>
      </table>
    </div>
  );
}
