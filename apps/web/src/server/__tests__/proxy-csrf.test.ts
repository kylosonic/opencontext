import { beforeEach, describe, expect, it, vi } from "vitest";
import { safeMutation } from "@/server/security/request-origin";
import { buildSecurityHeaders } from "@/server/security/security-headers";

beforeEach(() => {
  vi.unstubAllEnvs();
});

describe("proxy mutation origin checks", () => {
  it("rejects cross-site fetch metadata and same-site host ambiguity", () => {
    expect(
      safeMutation("POST", new Headers({ "sec-fetch-site": "cross-site" }), "app.test"),
    ).toBe(false);
    expect(
      safeMutation("POST", new Headers({ "sec-fetch-site": "same-site" }), "app.test"),
    ).toBe(false);
  });

  it("requires a same-origin proof when Origin and Referer are absent", () => {
    expect(safeMutation("POST", new Headers(), "app.test")).toBe(false);
    expect(
      safeMutation("POST", new Headers({ "content-type": "video/mp4" }), "app.test"),
    ).toBe(false);
    expect(
      safeMutation(
        "POST",
        new Headers({ "content-type": "application/json; charset=utf-8" }),
        "app.test",
      ),
    ).toBe(true);
    expect(
      safeMutation(
        "POST",
        new Headers({ "sec-fetch-site": "same-origin" }),
        "app.test",
      ),
    ).toBe(true);
  });

  it("allows non-cookie API-key mutations but not malformed bearer values", () => {
    expect(
      safeMutation(
        "POST",
        new Headers({
          authorization: `Bearer oc_live_${"a".repeat(43)}`,
          "content-type": "video/mp4",
        }),
        "app.test",
        "/api/jobs",
      ),
    ).toBe(true);
    expect(
      safeMutation(
        "POST",
        new Headers({ authorization: "Bearer oc_live_short" }),
        "app.test",
        "/api/jobs",
      ),
    ).toBe(false);
  });

  it("does not exempt Bearer credentials on cookie-only management routes", () => {
    const headers = new Headers({
      authorization: `Bearer oc_live_${"a".repeat(43)}`,
      "content-type": "application/x-www-form-urlencoded",
    });
    expect(safeMutation("POST", headers, "app.test", "/api/workspaces/ws/keys")).toBe(
      false,
    );
    expect(safeMutation("POST", headers, "app.test", "/api/billing/portal")).toBe(false);
    expect(safeMutation("POST", headers, "app.test", "/api/search")).toBe(true);
  });

  it("compares Origin and Referer to the trusted request host", () => {
    expect(
      safeMutation(
        "POST",
        new Headers({
          origin: "https://evil.test",
          "x-forwarded-host": "evil.test",
        }),
        "app.test",
      ),
    ).toBe(false);
    expect(
      safeMutation(
        "POST",
        new Headers({ referer: "https://app.test/app/jobs" }),
        "app.test",
      ),
    ).toBe(true);
  });

  it("accepts X-Forwarded-Host only when proxy trust is explicit", () => {
    vi.stubEnv("VERCEL", "1");
    expect(
      safeMutation(
        "POST",
        new Headers({
          origin: "https://public.test",
          "x-forwarded-host": "public.test",
        }),
        "internal:3000",
      ),
    ).toBe(true);

    vi.stubEnv("VERCEL", "0");
    expect(
      safeMutation(
        "POST",
        new Headers({
          origin: "https://public.test",
          "x-forwarded-host": "public.test",
        }),
        "internal:3000",
      ),
    ).toBe(false);
  });
});

describe("runtime security headers", () => {
  it("allows capture features and includes configured auth/storage origins", () => {
    const headers = buildSecurityHeaders(
      {
        AUTH_GOOGLE_ID: "google-id",
        AUTH_GOOGLE_SECRET: "google-secret",
        AUTH_OIDC_ISSUER: "https://sso.example.com/tenant/",
        STORAGE_S3_ENDPOINT: "http://minio.internal:9000",
      },
      "production",
    );
    expect(headers["Permissions-Policy"]).toContain("microphone=(self)");
    expect(headers["Permissions-Policy"]).toContain("display-capture=(self)");
    const csp = headers["Content-Security-Policy"]!;
    expect(csp).toContain("https://accounts.google.com");
    expect(csp).toContain("https://sso.example.com");
    expect(csp).toContain("http://minio.internal:9000");
    expect(csp).toContain("connect-src 'self' https: http://minio.internal:9000");
    expect(csp).toContain("img-src 'self' data: blob: https: http://minio.internal:9000");
  });
});
