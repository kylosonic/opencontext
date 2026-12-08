import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";
import { buildSecurityHeaders } from "./src/server/security/security-headers";

const appRoot = path.dirname(fileURLToPath(import.meta.url));
const hostedDbClient = path.join(appRoot, "src/server/db/prisma.hosted.ts");
const standaloneOutput = process.env.NEXT_OUTPUT_STANDALONE === "1";

const nextConfig: NextConfig = {
  agentRules: false,
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  poweredByHeader: false,
  ...(standaloneOutput ? { output: "standalone" as const } : {}),
  typescript: {
    tsconfigPath: "tsconfig.hosted.json",
  },
  transpilePackages: ["@kylosonic/opencontext-schemas", "@opencontext/config"],
  webpack(config: { resolve: { alias: Record<string, string | false> } }) {
    config.resolve.alias["@kylosonic/opencontext-schemas"] = path.resolve(
      appRoot,
      "../../packages/schemas/dist/index.js",
    );
    config.resolve.alias["@/server/db/prisma"] = hostedDbClient;
    config.resolve.alias["@prisma/adapter-better-sqlite3"] = false;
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
