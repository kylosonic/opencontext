import { execSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const GENERATED_SCHEMA_CANDIDATES = [
  path.join(REPO_ROOT, "node_modules", ".prisma", "client", "schema.prisma"),
  path.join(REPO_ROOT, "apps", "web", "node_modules", ".prisma", "client", "schema.prisma"),
];

function generatedDatasourceProvider(): string | null {
  for (const candidate of GENERATED_SCHEMA_CANDIDATES) {
    if (!existsSync(candidate)) continue;
    const schema = readFileSync(candidate, "utf8");
    const datasource = schema.match(/datasource\s+\w+\s*\{([\s\S]*?)\}/)?.[1];
    const provider = datasource?.match(/provider\s*=\s*"([^"]+)"/)?.[1];
    if (provider) return provider;
  }
  return null;
}

/**
 * One-time global setup: apply migrations to a dedicated test
 * SQLite database (apps/web/prisma/test.db — gitignored via *.db).
 * Runs once per `vitest run`, before any test file imports the client.
 */
export default function globalSetup() {
  const dirname = path.dirname(fileURLToPath(import.meta.url));
  const externalDatabaseUrl = process.env.OPENCONTEXT_TEST_DATABASE_URL?.trim();
  const databasePath = path.join(dirname, "prisma", "test.db");
  if (!externalDatabaseUrl) {
    rmSync(databasePath, { force: true });
    writeFileSync(databasePath, new Uint8Array());
  }
  const databaseUrl =
    externalDatabaseUrl || `file:${databasePath.replaceAll("\\", "/")}`;
  const postgres = /^postgres(?:ql)?:\/\//i.test(databaseUrl);
  try {
    if (generatedDatasourceProvider() !== (postgres ? "postgresql" : "sqlite")) {
      execSync("node ../../scripts/prisma-generate.mjs", {
        cwd: dirname,
        env: { ...process.env, DATABASE_URL: databaseUrl },
        stdio: "pipe",
        encoding: "utf8",
        windowsHide: true,
      });
    }
    execSync(
      `npx prisma migrate deploy --config ${
        postgres ? "prisma.postgres.config.ts" : "prisma.config.ts"
      }`,
      {
      cwd: dirname,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: "pipe",
      encoding: "utf8",
      windowsHide: true,
      },
    );
  } catch (error) {
    const output =
      (error as { stdout?: string; stderr?: string }).stdout ??
      (error as { stderr?: string }).stderr ??
      String(error);
    throw new Error(`prisma migrate deploy failed: ${output}`);
  }
}
