import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        navy: { DEFAULT: "#172B4D", 700: "#1E3A66", 600: "#264A82" },
        brand: { DEFAULT: "#2563EB", dark: "#1D4ED8", light: "#DBEAFE" },
        canvas: "#F4F7FB",
        ink: "#172033",
        muted: "#64748B",
        line: "#E2E8F0",
        ok: "#16A34A",
        caution: "#D97706",
        danger: "#DC2626",
        critical: "#991B1B",
        info: "#0284C7",
      },
      fontFamily: {
        sans: ["Pretendard", "Pretendard Variable", "Noto Sans KR", "system-ui", "sans-serif"],
      },
      borderRadius: { card: "12px" },
    },
  },
  plugins: [],
};
export default config;
