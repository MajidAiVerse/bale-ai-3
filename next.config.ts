import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Allow the Arena/E2B live-preview origin to load dev resources/HMR.
  allowedDevOrigins: ["*.e2b.app", "*.arena.site", "*.arena.ai"],
};

export default nextConfig;
