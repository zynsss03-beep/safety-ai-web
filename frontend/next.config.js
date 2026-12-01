/** @type {import('next').NextConfig} */
// 일반 실행/Docker: standalone 서버. GitHub Pages 데모(NEXT_PUBLIC_DEMO=1): 정적 파일로 내보내기(output: export).
const isDemo = process.env.NEXT_PUBLIC_DEMO === "1";
const nextConfig = {
  reactStrictMode: true,
  output: isDemo ? "export" : "standalone",
  basePath: process.env.NEXT_PUBLIC_BASE_PATH || "",
  images: { unoptimized: true },
};
module.exports = nextConfig;
