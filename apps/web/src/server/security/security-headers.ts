import type { EnvRecord } from "@opencontext/config";

function httpOrigin(raw: string | undefined): string | null {
  if (!raw?.trim()) return null;
  try {
    const parsed = new URL(raw);
    return ["http:", "https:"].includes(parsed.protocol) ? parsed.origin : null;
  } catch {
    return null;
  }
}

function googleConfigured(env: EnvRecord): boolean {
  return Boolean(env.AUTH_GOOGLE_ID?.trim() && env.AUTH_GOOGLE_SECRET?.trim());
}

function oidcOrigin(env: EnvRecord): string | null {
  return httpOrigin(env.AUTH_OIDC_ISSUER?.trim());
}

export function buildSecurityHeaders(
  env: EnvRecord = process.env,
  nodeEnv = process.env.NODE_ENV,
): Record<string, string> {
  const storageOrigin = httpOrigin(env.STORAGE_S3_ENDPOINT?.trim());
  const oidc = oidcOrigin(env);
  const formOrigins = [
    "'self'",
    "https://github.com",
    ...(googleConfigured(env) ? ["https://accounts.google.com"] : []),
    ...(oidc ? [oidc] : []),
  ].join(" ");
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${nodeEnv === "development" ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: https:${storageOrigin ? ` ${storageOrigin}` : ""}`,
    `media-src 'self' blob: https:${storageOrigin ? ` ${storageOrigin}` : ""}`,
    "font-src 'self' data:",
    `connect-src 'self' https:${storageOrigin ? ` ${storageOrigin}` : ""}`,
    "frame-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    `form-action ${formOrigins}`,
    "frame-ancestors 'self'",
  ].join("; ");

  return {
    "Content-Security-Policy": csp,
    "X-Frame-Options": "SAMEORIGIN",
    "X-Content-Type-Options": "nosniff",
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy":
      "camera=(), microphone=(self), display-capture=(self), geolocation=(), browsing-topics=()",
    "X-DNS-Prefetch-Control": "off",
  };
}

export function applySecurityHeaders<T extends Response>(
  response: T,
  env: EnvRecord = process.env,
  nodeEnv = process.env.NODE_ENV,
): T {
  for (const [name, value] of Object.entries(buildSecurityHeaders(env, nodeEnv))) {
    response.headers.set(name, value);
  }
  return response;
}
