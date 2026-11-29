import { beforeEach, describe, expect, it, vi } from "vitest";

const { authMock } = vi.hoisted(() => ({ authMock: { auth: vi.fn() } }));
vi.mock("@/auth", () => ({ auth: authMock.auth }));

import { GET as jobsGet } from "@/app/api/jobs/route";
import { GET as jobGet } from "@/app/api/jobs/[id]/route";
import { GET as keysGet, POST as keysPost } from "@/app/api/keys/route";
import { GET as usageGet } from "@/app/api/usage/route";
import { prisma } from "@/server/db/prisma";
import { initialStageStates } from "@/server/jobs";
import { createApiKey } from "@/server/security/api-keys";
import { RATE_LIMITS, resetRateLimits } from "@/server/security/rate-limit";
import { requireAuthWithLimit } from "@/server/session-guard";
import { createWorkspace } from "@/server/workspaces";
import { createUser, resetDatabase } from "./helpers";

function asUser(userId: string): void {
  authMock.auth.mockResolvedValue({ user: { id: userId, name: "Test User" } });
}

function keyRequest(url: string, token: string, init: RequestInit = {}): Request {
  return new Request(url, {
    ...init,
    headers: {
      ...Object.fromEntries(new Headers(init.headers).entries()),
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
  });
}

async function makeJob(
  userId: string,
  workspaceId: string | null = null,
): Promise<string> {
  const job = await prisma.job.create({
    data: {
      userId,
      workspaceId,
      displayName: "sample.mp4",
      status: "QUEUED",
      stageStates: initialStageStates(),
    },
  });
  return job.id;
}

beforeEach(async () => {
  authMock.auth.mockReset();
  await resetDatabase();
  await resetRateLimits();
});

describe("API-key management", () => {
  it("creates a personal key and stores only a prefix and SHA-256 hash", async () => {
    const user = await createUser();
    asUser(user.id);
    const response = await keysPost(
      new Request("http://test.local/api/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "CI",
          scopes: ["jobs:read", "jobs:write"],
        }),
      }),
    );
    expect(response.status).toBe(201);
    const payload = (await response.json()) as {
      token: string;
      apiKey: { id: string; prefix: string };
    };
    expect(payload.token).toMatch(/^oc_live_[A-Za-z0-9_-]{43}$/);
    expect(payload.apiKey.prefix).toBe(payload.token.slice(0, 12));
    const row = await prisma.apiKey.findUnique({ where: { id: payload.apiKey.id } });
    expect(row?.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(row?.tokenHash).not.toContain(payload.token);

    const listed = await keysGet();
    expect(listed.status).toBe(200);
    expect(await listed.json()).toEqual([expect.objectContaining({ id: payload.apiKey.id })]);
  });

  it("never allows a bearer API key to mint another key", async () => {
    const user = await createUser();
    const created = await createApiKey(user.id, null, {
      name: "CI",
      scopes: ["jobs:read"],
    });
    if (created.kind !== "OK") throw new Error("key creation failed");
    authMock.auth.mockResolvedValue(null);

    const response = await keysPost(
      keyRequest("http://test.local/api/keys", created.token, {
        method: "POST",
        body: JSON.stringify({ name: "Escalation", scopes: ["jobs:write"] }),
      }),
    );
    expect(response.status).toBe(401);
  });
});

describe("API-key authentication and isolation", () => {
  it("rejects expired and revoked keys", async () => {
    const user = await createUser();
    const created = await createApiKey(user.id, null, {
      name: "CI",
      scopes: ["jobs:read"],
    });
    if (created.kind !== "OK") throw new Error("key creation failed");

    await prisma.apiKey.update({
      where: { id: created.apiKey.id },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });
    expect(
      await (await jobsGet(keyRequest("http://test.local/api/jobs", created.token))).status,
    ).toBe(401);

    await prisma.apiKey.update({
      where: { id: created.apiKey.id },
      data: { expiresAt: null, revokedAt: new Date() },
    });
    expect(
      await (await jobsGet(keyRequest("http://test.local/api/jobs", created.token))).status,
    ).toBe(401);
  });

  it("enforces scopes before invoking a route", async () => {
    const user = await createUser();
    const created = await createApiKey(user.id, null, {
      name: "Read only",
      scopes: ["jobs:read"],
    });
    if (created.kind !== "OK") throw new Error("key creation failed");

    const response = await usageGet(
      keyRequest("http://test.local/api/usage", created.token),
    );
    expect(response.status).toBe(403);
    expect((await response.json()).error.message).toContain("usage:read");
  });

  it("keeps personal and workspace keys inside their declared boundary", async () => {
    const owner = await createUser();
    const workspace = await createWorkspace(owner.id, "Engineering");
    if (workspace.kind !== "OK") throw new Error("workspace creation failed");
    const personalJob = await makeJob(owner.id);
    const teamJob = await makeJob(owner.id, workspace.workspace.id);

    const personal = await createApiKey(owner.id, null, {
      name: "Personal",
      scopes: ["jobs:read"],
    });
    const team = await createApiKey(owner.id, workspace.workspace.id, {
      name: "Team",
      scopes: ["jobs:read"],
    });
    if (personal.kind !== "OK" || team.kind !== "OK") throw new Error("key setup failed");

    expect(
      await (
        await jobGet(keyRequest(`http://test.local/api/jobs/${teamJob}`, personal.token), {
          params: Promise.resolve({ id: teamJob }),
        } as never)
      ).status,
    ).toBe(403);
    expect(
      await (
        await jobGet(keyRequest(`http://test.local/api/jobs/${personalJob}`, team.token), {
          params: Promise.resolve({ id: personalJob }),
        } as never)
      ).status,
    ).toBe(403);

    const personalList = (await (
      await jobsGet(keyRequest("http://test.local/api/jobs", personal.token))
    ).json()) as Array<{ id: string }>;
    const teamList = (await (
      await jobsGet(keyRequest("http://test.local/api/jobs", team.token))
    ).json()) as Array<{ id: string }>;
    expect(personalList.map((job) => job.id)).toEqual([personalJob]);
    expect(teamList.map((job) => job.id)).toEqual([teamJob]);
  });

  it("rate-limits by key id rather than the creating user", async () => {
    const user = await createUser();
    const created = await createApiKey(user.id, null, {
      name: "CI",
      scopes: ["jobs:read"],
    });
    if (created.kind !== "OK") throw new Error("key creation failed");
    const request = keyRequest("http://test.local/api/jobs", created.token);
    expect(
      await requireAuthWithLimit(request, {
        namespace: "test-key-limit",
        budget: { limit: 1, windowMs: 60_000 },
        subject: "Test",
        requiredScope: "jobs:read",
      }),
    ).toEqual(expect.objectContaining({ kind: "OK", authType: "API_KEY" }));
    const blocked = await requireAuthWithLimit(request, {
      namespace: "test-key-limit",
      budget: { limit: 1, windowMs: 60_000 },
      subject: "Test",
      requiredScope: "jobs:read",
    });
    expect(blocked.kind).toBe("DENIED");
    if (blocked.kind === "DENIED") expect(blocked.response.status).toBe(429);
    expect(RATE_LIMITS.jobsRead.limit).toBeGreaterThan(0);
  });
});
