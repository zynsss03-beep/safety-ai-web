"use client";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend } from "recharts";
import { AXIS_UNIT, fmtHM, fmt } from "@/lib/format";

const AXIS_COLORS: Record<string, string> = { ax: "#2563EB", ay: "#0D9488", az: "#7C3AED", gx: "#D97706", gy: "#DB2777", gz: "#475569" };

export function ThresholdLines({ t }: { t?: { caution: number; warning: number; priority: number } }) {
  const th = t || { caution: 40, warning: 60, priority: 80 };
  return (
    <>
      <ReferenceLine y={th.caution} stroke="#D97706" strokeDasharray="4 4" label={{ value: `주의 ${th.caution}`, fontSize: 10, fill: "#D97706", position: "insideTopRight" }} />
      <ReferenceLine y={th.warning} stroke="#DC2626" strokeDasharray="4 4" label={{ value: `사전 경고 ${th.warning}`, fontSize: 10, fill: "#DC2626", position: "insideTopRight" }} />
      <ReferenceLine y={th.priority} stroke="#991B1B" strokeDasharray="4 4" label={{ value: `우선 확인 ${th.priority}`, fontSize: 10, fill: "#991B1B", position: "insideTopRight" }} />
    </>
  );
}

// 위험징후 점수 추세 (상대적 위험징후 지표 0~100)
export function ScoreTrend({ points, thresholds, height = 260, withMax = true }: { points: { t: string; avg?: number; max?: number; score?: number }[]; thresholds?: any; height?: number; withMax?: boolean }) {
  const data = points.map((p) => ({ label: fmtHM(p.t), full: fmt(p.t), avg: p.avg ?? p.score ?? null, max: p.max ?? null }));
  return (
    <div style={{ height }} role="img" aria-label="위험징후 점수 추세 그래프. 단위: 점(0~100)">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
          <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" />
          <XAxis dataKey="label" tick={{ fontSize: 11 }} minTickGap={24} />
          <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} unit="점" />
          <Tooltip labelFormatter={(_, p) => (p?.[0]?.payload?.full ? `${p[0].payload.full} (KST)` : "")} formatter={(v: any, n: any) => [`${v}점`, n]} />
          <ThresholdLines t={thresholds} />
          <Line type="monotone" dataKey="avg" name={withMax ? "평균 점수" : "위험징후 점수"} stroke="#2563EB" strokeWidth={2} dot={!withMax ? { r: 2 } : false} connectNulls isAnimationActive={false} />
          {withMax && <Line type="monotone" dataKey="max" name="최고 점수" stroke="#DC2626" strokeWidth={1.5} dot={false} connectNulls isAnimationActive={false} />}
          {withMax && <Legend wrapperStyle={{ fontSize: 12 }} />}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

// 센서 3축 신호 + 정상 기준 범위. 기준 이탈 샘플은 적색 점으로 강조한다.
export function SignalChart({ points, axes, band, height = 300 }: { points: any[]; axes: string[]; band: any; height?: number }) {
  const data = points.map((p, i) => ({ ...p, label: fmt(p.ts).slice(6), n: i + 1 }));
  const vals: number[] = [];
  data.forEach((d) => axes.forEach((a) => vals.push(d[a])));
  if (band) axes.forEach((a) => band[a] && vals.push(band[a].min, band[a].max));
  const lo = vals.length ? Math.min(...vals) : -1;
  const hi = vals.length ? Math.max(...vals) : 1;
  const pad = (hi - lo) * 0.08 || 1;
  const unit = AXIS_UNIT[axes[0]];
  return (
    <div style={{ height }} role="img" aria-label={`센서 신호 그래프. 단위: ${unit}. 점선은 정상 기준 범위, 적색 점은 기준 이탈 샘플`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, left: -8, bottom: 0 }}>
          <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" />
          <XAxis dataKey="label" tick={{ fontSize: 10 }} minTickGap={28} />
          <YAxis domain={[Math.floor(lo - pad), Math.ceil(hi + pad)]} tick={{ fontSize: 11 }} unit={` ${unit}`} width={70} />
          <Tooltip labelFormatter={(_, p) => (p?.[0]?.payload?.ts ? `${fmt(p[0].payload.ts)} (KST) · 샘플 ${p[0].payload.n}` : "")} formatter={(v: any, n: any) => [`${Number(v).toFixed(2)} ${AXIS_UNIT[n] || unit}`, n]} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {band && axes.map((a) => band[a] && (
            <ReferenceLine key={a + "min"} y={band[a].min} stroke={AXIS_COLORS[a]} strokeDasharray="5 4" strokeOpacity={0.55} />
          ))}
          {band && axes.map((a) => band[a] && (
            <ReferenceLine key={a + "max"} y={band[a].max} stroke={AXIS_COLORS[a]} strokeDasharray="5 4" strokeOpacity={0.55} />
          ))}
          {axes.map((a) => (
            <Line
              key={a}
              type="monotone"
              dataKey={a}
              name={a}
              stroke={AXIS_COLORS[a]}
              strokeWidth={1.8}
              isAnimationActive={false}
              dot={(p: any) => {
                const out = p.payload?.out?.includes(a);
                return <circle key={`${a}-${p.index}`} cx={p.cx} cy={p.cy} r={out ? 5 : 2} fill={out ? "#DC2626" : AXIS_COLORS[a]} stroke={out ? "#fff" : "none"} strokeWidth={1} />;
              }}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
