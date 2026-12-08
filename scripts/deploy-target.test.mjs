import assert from "node:assert/strict";
import test from "node:test";
import { isVercelProtectionResponse, resolveDeployTarget } from "./deploy-target.mjs";

test("isVercelProtectionResponse only recognizes Vercel Deployment Protection", async () => {
  assert.equal(
    await isVercelProtectionResponse(new Response(null, {
      status: 302,
      headers: { location: "https://vercel.com/sso-api?url=https%3A%2F%2Fexample.com" },
    })),
    true,
  );
  assert.equal(
    await isVercelProtectionResponse(new Response(null, {
      status: 302,
      headers: { location: "https://example.com/login" },
    })),
    false,
  );
  assert.equal(
    await isVercelProtectionResponse(new Response(null, {
      status: 500,
      headers: { location: "https://vercel.com/sso-api" },
    })),
    false,
  );
  assert.equal(
    await isVercelProtectionResponse(new Response(JSON.stringify({
      protection: { vercel_auth_enabled: true },
    }), {
      status: 401,
      headers: { server: "Vercel", "content-type": "application/json" },
    })),
    true,
  );
  assert.equal(
    await isVercelProtectionResponse(new Response(JSON.stringify({
      error: "unauthorized",
    }), {
      status: 401,
      headers: { server: "Vercel", "content-type": "application/json" },
    })),
    false,
  );
});

test("resolveDeployTarget prefers the immutable deployment URL", async () => {
  let requestedUrl;
  const result = await resolveDeployTarget({
    directUrl: "https://deployment.example.com/path",
    fallbackUrl: "https://app.example.com",
    fetchImpl: async (url) => {
      requestedUrl = url;
      return new Response('{"ready":true}', { status: 200 });
    },
  });

  assert.equal(requestedUrl, "https://deployment.example.com/api/health/ready");
  assert.deepEqual(result, {
    baseUrl: "https://deployment.example.com",
    fallbackUsed: false,
    directStatus: 200,
  });
});

test("resolveDeployTarget uses the canonical alias only for Vercel SSO protection", async () => {
  const protectedResult = await resolveDeployTarget({
    directUrl: "https://deployment.example.com",
    fallbackUrl: "https://app.example.com/path",
    fetchImpl: async () => new Response(null, {
      status: 302,
      headers: { location: "https://vercel.com/sso-api?url=https%3A%2F%2Fdeployment.example.com" },
    }),
  });
  assert.deepEqual(protectedResult, {
    baseUrl: "https://app.example.com",
    fallbackUsed: true,
    directStatus: 302,
  });

  const failedResult = await resolveDeployTarget({
    directUrl: "https://deployment.example.com",
    fallbackUrl: "https://app.example.com",
    fetchImpl: async () => new Response("failure", { status: 500 }),
  });
  assert.equal(failedResult.baseUrl, "https://deployment.example.com");
  assert.equal(failedResult.fallbackUsed, false);
});

test("resolveDeployTarget requires a safe fallback when Vercel protection is present", async () => {
  await assert.rejects(
    resolveDeployTarget({
      directUrl: "https://deployment.example.com",
      fallbackUrl: "",
      fetchImpl: async () => new Response(null, {
        status: 302,
        headers: { location: "https://vercel.com/sso-api" },
      }),
    }),
    /FALLBACK_TARGET_URL is required/,
  );
  await assert.rejects(
    resolveDeployTarget({ directUrl: "https://user:pass@example.com", fallbackUrl: "" }),
    /must not embed credentials/,
  );
});

test("resolveDeployTarget does not hide direct network failures with a fallback", async () => {
  const result = await resolveDeployTarget({
    directUrl: "https://deployment.example.com",
    fallbackUrl: "https://app.example.com",
    fetchImpl: async () => {
      throw new Error("DNS failure");
    },
  });
  assert.equal(result.baseUrl, "https://deployment.example.com");
  assert.equal(result.fallbackUsed, false);
  assert.equal(result.directStatus, null);
});
