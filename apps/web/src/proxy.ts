import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import { authConfig } from "@/auth.config";
import {
  isApiKeyRoute,
  safeMutation,
} from "@/server/security/request-origin";
import { applySecurityHeaders } from "@/server/security/security-headers";

/**
 * Route protection (identity.md B1/B4/B5):
 * - /app/**          → session required; anonymous visitors are sent to
 *                      /auth/signin with a callbackUrl back to where they
 *                      were going.
 * - /api/jobs/** and /api/workspaces/** → session required; anonymous callers get a 401 JSON
 *                      error envelope (the API never renders sign-in UI).
 * - everything else (/api/demo/**, /api/worker/**, /api/admin/**,
 *   /auth/**, landing, docs) is open or authenticated by its own layer.
 */
const { auth } = NextAuth(authConfig);

function withSecurityHeaders(response: NextResponse): NextResponse {
  return applySecurityHeaders(response);
}

export const proxy = auth((req) => {
  const { pathname, search } = req.nextUrl;

  // Auth.js may normalize nextUrl to its internal bind host inside a
  // container. The incoming Host header is the value browser Origin must
  // match; forwarded hosts are still ignored unless proxy trust is explicit.
  const requestHost = req.headers.get("host") || req.nextUrl.host;
  if (!safeMutation(req.method, req.headers, requestHost, pathname)) {
    return withSecurityHeaders(NextResponse.json(
      { error: { code: "FORBIDDEN", message: "Cross-site request rejected" } },
      { status: 403 },
    ));
  }

  const authorization = req.headers.get("authorization")?.trim() ?? "";
  const apiKeyRequest =
    isApiKeyRoute(pathname) &&
    /^Bearer\s+oc_live_[A-Za-z0-9_-]{32,256}$/i.test(authorization);

  if (!req.auth && !apiKeyRequest) {
    if (pathname.startsWith("/api/")) {
      return withSecurityHeaders(NextResponse.json(
        { error: { code: "UNAUTHORIZED", message: "Sign in required" } },
        { status: 401 },
      ));
    }
    const callbackUrl = `${pathname}${search}`;
    const signInUrl = new URL("/auth/signin", req.nextUrl);
    signInUrl.searchParams.set("callbackUrl", callbackUrl);
    return withSecurityHeaders(NextResponse.redirect(signInUrl));
  }

  return withSecurityHeaders(NextResponse.next());
});

export const config = {
  matcher: [
    "/app/:path*",
    "/api/jobs/:path*",
    "/api/uploads/:path*",
    "/api/workspaces/:path*",
    "/api/invites/:path*",
    "/api/imports/:path*",
    "/api/search",
    "/api/usage",
    "/api/usage/:path*",
    "/api/billing/:path*",
    "/api/keys/:path*",
  ],
};
