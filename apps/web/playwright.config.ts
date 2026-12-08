import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const dirname = __dirname;
const databasePath = path.join(dirname, "prisma", "e2e.db").replaceAll("\\", "/");

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["line"], ["html", { open: "never" }]] : "line",
  use: {
    baseURL: "http://127.0.0.1:3100",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command:
      "node -e \"const fs=require('node:fs'); fs.rmSync('prisma/e2e.db',{force:true}); fs.writeFileSync('prisma/e2e.db',new Uint8Array())\" && " +
      "node ../../scripts/prisma-generate.mjs && " +
      "npx prisma migrate deploy --config prisma.config.ts && " +
      "node -e \"const fs=require('node:fs'); const root='.next/standalone/apps/web'; fs.rmSync(root+'/.next/static',{recursive:true,force:true}); fs.cpSync('.next/static',root+'/.next/static',{recursive:true}); if(fs.existsSync('public')) { fs.rmSync(root+'/public',{recursive:true,force:true}); fs.cpSync('public',root+'/public',{recursive:true}); }\" && " +
      "node .next/standalone/apps/web/server.js",
    url: "http://127.0.0.1:3100/api/health/ready",
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    env: {
      ...process.env,
      NODE_ENV: "production",
      OPENCONTEXT_ENV: "local",
      DATABASE_URL: `file:${databasePath}`,
      AUTH_SECRET: "opencontext-e2e-auth-secret-not-for-runtime",
      AUTH_TRUST_HOST: "true",
      DEV_AUTH_ENABLED: "true",
      DEV_AUTH_EMAIL: "playwright@opencontext.dev",
      STORAGE_PROVIDER: "local",
      STORAGE_PATH: ".test-storage",
      NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3100",
      APP_BASE_URL: "http://127.0.0.1:3100",
      HOSTNAME: "127.0.0.1",
      PORT: "3100",
    },
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
