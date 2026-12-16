import { existsSync } from "node:fs";
import type { NextConfig } from "next";

// The single env file lives at the repo root; Next.js only reads its own directory.
const envFile = new URL("../../.env", import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

const nextConfig: NextConfig = {
  allowedDevOrigins:["192.168.1.43"],
  cacheComponents: true,
  partialPrefetching: true,
  // Workspace packages ship TypeScript source, so Next.js must compile them.
  transpilePackages: ["@workforce/shared"],
  // Phase 14 renamed "AI models" to "Model routing"; keys moved to Settings > AI Providers.
  async redirects() {
    return [{ source: "/ai-models", destination: "/model-routing", permanent: false }];
  },
  // The customer session cookie (/api/auth, Better Auth) and the platform area's session cookie must be same-site with the dashboard (vercel.app and railway.app are different
  // sites, and browsers drop cross-site cookies), so its API calls go through this origin and are forwarded to the API.
  async rewrites() {
    const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
    return [
      { source: "/api/auth/:path*", destination: `${api}/api/auth/:path*` },
      { source: "/api/platform/:path*", destination: `${api}/platform/:path*` },
    ];
  },
};

export default nextConfig;
