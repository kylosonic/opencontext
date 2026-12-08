import type { NextConfig } from "next";
import path from "node:path";
import { buildSecurityHeaders } from "./src/server/security/security-headers";

const standaloneOutput = process.env.NEXT_OUTPUT_STANDALONE === "1";

const nextConfig: NextConfig = {
  agentRules: false,
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  poweredByHeader: false,
  ...(standaloneOutput ? { output: "standalone" as const } : {}),
  transpilePackages: ["@kylosonic/opencontext-schemas", "@opencontext/config"],
  webpack(config) {
    config.resolve.alias["@kylosonic/opencontext-schemas"] = path.resolve(
      process.cwd(),
      "../../packages/schemas/dist/index.js",
    );
    return config;
  },
  async headers() {
    return [{
      source: "/(.*)",
      headers: Object.entries(buildSecurityHeaders()).map(([key, value]) => ({ key, value })),
    }];
  },
};

export default nextConfig;
