// 모든 시각은 UTC로 저장되고 화면에는 한국시간(Asia/Seoul)으로 표시한다.
const fmtParts = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function parts(iso: string) {
  const o: Record<string, string> = {};
  for (const p of fmtParts.formatToParts(new Date(iso))) o[p.type] = p.value;
  if (o.hour === "24") o.hour = "00";
  return o;
}

export function fmt(iso?: string | null): string {
  if (!iso) return "-";
  const p = parts(iso);
  return `${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

export function fmtDate(iso?: string | null): string {
  if (!iso) return "-";
  const p = parts(iso);
  return `${p.year}-${p.month}-${p.day}`;
}

export function fmtHM(iso?: string | null): string {
  if (!iso) return "-";
  const p = parts(iso);
  return `${p.hour}:${p.minute}`;
}

export function ago(iso?: string | null): string {
  if (!iso) return "수신 이력 없음";
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 10) return "방금 전";
  if (s < 60) return `${s}초 전`;
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  return `${Math.floor(s / 86400)}일 전`;
}

export const num = (v: any, d = 1) => (v === null || v === undefined || Number.isNaN(v) ? "-" : Number(v).toFixed(d));

export const SOURCE_LABEL: Record<string, string> = {
  manual: "수동 입력(시뮬레이션)",
  scenario: "시나리오 재생(시뮬레이션)",
  simulation: "시뮬레이션 데이터",
  hardware: "실제 센서",
};

export const WORK_STATES: { value: string; label: string }[] = [
  { value: "walking", label: "보행" },
  { value: "stairs", label: "계단 이동" },
  { value: "repetitive", label: "반복 작업" },
  { value: "rest", label: "휴식" },
];
export const WORK_STATE_LABEL: Record<string, string> = Object.fromEntries(WORK_STATES.map((w) => [w.value, w.label]));
export const TRADES = ["철근공", "형틀목공", "비계공", "설비공"];
export const PLACEMENTS = ["chest", "left_shoe", "right_shoe"] as const;
export const PLACEMENT_LABEL: Record<string, string> = { chest: "작업복 상체", left_shoe: "왼쪽 안전화", right_shoe: "오른쪽 안전화" };
export const AXES = ["ax", "ay", "az", "gx", "gy", "gz"] as const;
export const AXIS_UNIT: Record<string, string> = { ax: "m/s²", ay: "m/s²", az: "m/s²", gx: "rad/s", gy: "rad/s", gz: "rad/s" };
export const ACC_AXES = ["ax", "ay", "az"];
export const GYRO_AXES = ["gx", "gy", "gz"];
