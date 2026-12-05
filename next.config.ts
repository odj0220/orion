import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 자동 시작 시 ~/Library/Application Support/Orion 에 복사해 실행한다 (scripts/install-autostart.sh)
  output: "standalone",
  // 집 와이파이(폰 등)에서 개발 서버에 접속할 수 있게 허용 (.env.local의 ORION_DEV_ORIGINS, 쉼표로 구분. 예: 192.168.0.*)
  allowedDevOrigins: (process.env.ORION_DEV_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  // 개발 표시(N 버튼)가 채팅 입력창을 가리지 않게 위로 이동
  devIndicators: { position: "top-right" },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
