import type { NextConfig } from "next";
const config: NextConfig = {
  output: process.env.DOCKER_BUILD === "true" ? "standalone" : undefined,
  async rewrites() {
    if (process.env.VERCEL) return [];
    const origin = process.env.ERP_API_ORIGIN ?? "http://127.0.0.1:4008";
    return [{ source: "/api/v1/:path*", destination: origin + "/api/v1/:path*" }];
  },
};
export default config;
