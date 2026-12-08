import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_TIMEOUT_MS = 15_000;
const VERCEL_SSO_REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);

function normalizeBaseUrl(raw, name) {
  const value = typeof raw === "string" ? raw.trim() : "";
  assert.ok(value, `${name} is required`);

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${name} must be a valid URL`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`${name} must use http or https`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`${name} must not embed credentials`);
  }
  return parsed.origin;
}

/**
 * Detect the redirect emitted by Vercel Deployment Protection before a browser
 * reaches the immutable deployment hostname.
 */
export async function isVercelProtectionResponse(response) {
  if (VERCEL_SSO_REDIRECT_CODES.has(response.status)) {
    const location = response.headers.get("location") ?? "";
    try {
      const redirect = new URL(location);
      return redirect.protocol === "https:" && redirect.hostname === "vercel.com"
        && redirect.pathname === "/sso-api";
    } catch {
      return false;
    }
  }

  if (response.status !== 401 || response.headers.get("server")?.toLowerCase() !== "vercel") {
    return false;
  }
  const text = await response.text();
  try {
    const body = JSON.parse(text);
    return body?.protection?.vercel_auth_enabled === true;
  } catch {
    return false;
  }
}

/**
 * Prefer the immutable deployment URL. Use the canonical production alias only
 * when Vercel positively identifies that immutable host as SSO-protected. All
 * other failures remain attached to the direct URL so the smoke run can fail
 * closed and expose the real deployment problem.
 */
export async function resolveDeployTarget({
  directUrl,
  fallbackUrl,
  fetchImpl = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const directBaseUrl = normalizeBaseUrl(directUrl, "DIRECT_TARGET_URL");

  try {
    const response = await fetchImpl(`${directBaseUrl}/api/health/ready`, {
      method: "GET",
      redirect: "manual",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!await isVercelProtectionResponse(response)) {
      return {
        baseUrl: directBaseUrl,
        fallbackUsed: false,
        directStatus: response.status,
      };
    }

    const fallbackBaseUrl = normalizeBaseUrl(fallbackUrl, "FALLBACK_TARGET_URL");
    return {
      baseUrl: fallbackBaseUrl,
      fallbackUsed: fallbackBaseUrl !== directBaseUrl,
      directStatus: response.status,
    };
  } catch (error) {
    if (error instanceof assert.AssertionError || error instanceof Error
      && error.message.includes("FALLBACK_TARGET_URL")) {
      throw error;
    }
    // A network failure is a deployment failure, not evidence of Vercel SSO.
    return {
      baseUrl: directBaseUrl,
      fallbackUsed: false,
      directStatus: null,
    };
  }
}

function parseCliArguments(argv) {
  const values = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument !== "--direct" && argument !== "--fallback") {
      throw new Error(`Unknown argument: ${argument}`);
    }
    const value = argv[index + 1];
    if (value === undefined) throw new Error(`Missing value for ${argument}`);
    values[argument.slice(2)] = value;
    index += 1;
  }
  return values;
}

async function runCli() {
  try {
    const args = parseCliArguments(process.argv.slice(2));
    const result = await resolveDeployTarget({
      directUrl: args.direct,
      fallbackUrl: args.fallback,
    });
    if (result.fallbackUsed) {
      console.error(
        `[deploy-target] Immutable deployment returned Vercel Deployment Protection (${result.directStatus}); verifying canonical production alias instead.`,
      );
    }
    process.stdout.write(`${result.baseUrl}\n`);
  } catch (error) {
    console.error(`[deploy-target] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  await runCli();
}
