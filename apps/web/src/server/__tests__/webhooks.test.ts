import { createCipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { authSecret } from "@opencontext/config";

const { authMock } = vi.hoisted(() => ({ authMock: { auth: vi.fn() } }));
vi.mock("@/auth", () => ({ auth: authMock.auth }));

import {
  GET as endpointsGet,
  POST as endpointsPost,
} from "@/app/api/workspaces/[id]/webhooks/route";
import { PATCH as endpointPatch } from "@/app/api/workspaces/[id]/webhooks/[webhookId]/route";
import { prisma } from "@/server/db/prisma";
import { initialStageStates } from "@/server/jobs";
import { claimJob, completeJob } from "@/server/queue";
import { resetRateLimits } from "@/server/security/rate-limit";
import {
  addWorkspaceMember,
  createWorkspace,
} from "@/server/workspaces";
import {
  decryptWebhookSecret,
  encryptWebhookSecret,
} from "@/server/webhooks/encryption";
import {
  createWorkspaceWebhookEndpoint,
  listWorkspaceWebhookEndpoints,
  updateWorkspaceWebhookEndpoint,
} from "@/server/webhooks/endpoints";
import {
  dispatchWebhookDeliveries,
  enqueueTerminalWebhookDeliveries,
} from "@/server/webhooks/deliveries";
import {
  buildWebhookHeaders,
  sendPinnedWebhookRequest,
  resolveWebhookDestination,
  signWebhookBody,
  type WebhookTransport,
} from "@/server/webhooks/transport";
import { createQueuedJob, createUser, resetDatabase } from "./helpers";

function asUser(userId: string): void {
  authMock.auth.mockResolvedValue({ user: { id: userId, name: "Webhook User" } });
}

function routeContext(id: string, webhookId = "unused") {
  return { params: Promise.resolve({ id, webhookId }) };
}

function successfulTransport(): WebhookTransport & {
  resolve: ReturnType<typeof vi.fn>;
  request: ReturnType<typeof vi.fn>;
} {
  return {
    resolve: vi.fn(async () => ({ address: "93.184.216.34", family: 4 as const })),
    request: vi.fn(async () => ({ statusCode: 204, bodySnippet: "" })),
  };
}

async function createEndpoint(
  workspaceId: string,
  userId: string,
  url = "https://93.184.216.34/opencontext",
): Promise<{ id: string; secret: string }> {
  const result = await createWorkspaceWebhookEndpoint(workspaceId, userId, {
    name: "Automation",
    url,
    events: ["job.completed", "job.partial", "job.failed"],
  });
  if (result.kind !== "OK") throw new Error(`endpoint creation failed: ${result.kind}`);
  return { id: result.endpoint.id, secret: result.secret };
}

beforeEach(async () => {
  authMock.auth.mockReset();
  await resetDatabase();
  await resetRateLimits();
});

describe("webhook secret encryption", () => {
  it("round-trips AES-256-GCM ciphertext and rejects tampering", () => {
    const secret = "whsec_test-value-that-must-stay-private";
    const encrypted = encryptWebhookSecret(secret);
    expect(encrypted).not.toContain(secret);
    expect(decryptWebhookSecret(encrypted)).toBe(secret);

    const last = encrypted.at(-1);
    const tampered = `${encrypted.slice(0, -1)}${last === "A" ? "B" : "A"}`;
    expect(() => decryptWebhookSecret(tampered)).toThrow();
  });

  it("decrypts with an ordered key ring after DATA_ENCRYPTION_KEY rotation", () => {
    const oldKey = "old-data-encryption-key-32-characters-minimum";
    const newKey = "new-data-encryption-key-32-characters-minimum";
    const previous = process.env.DATA_ENCRYPTION_KEY;
    const previousRing = process.env.DATA_ENCRYPTION_KEY_PREVIOUS;
    try {
      vi.stubEnv("DATA_ENCRYPTION_KEY", oldKey);
      delete process.env.DATA_ENCRYPTION_KEY_PREVIOUS;
      const encrypted = encryptWebhookSecret("rotated-secret");
      expect(encrypted).toMatch(/^v2\.[a-f0-9]{16}\./);

      vi.stubEnv("DATA_ENCRYPTION_KEY", newKey);
      vi.stubEnv("DATA_ENCRYPTION_KEY_PREVIOUS", oldKey);
      expect(decryptWebhookSecret(encrypted)).toBe("rotated-secret");
    } finally {
      if (previous === undefined) delete process.env.DATA_ENCRYPTION_KEY;
      else process.env.DATA_ENCRYPTION_KEY = previous;
      if (previousRing === undefined) delete process.env.DATA_ENCRYPTION_KEY_PREVIOUS;
      else process.env.DATA_ENCRYPTION_KEY_PREVIOUS = previousRing;
      vi.unstubAllEnvs();
    }
  });

  it("continues to decrypt legacy v1 AUTH_SECRET ciphertext", () => {
    const raw = "legacy-webhook-secret";
    const iv = randomBytes(12);
    const key = Buffer.from(
      hkdfSync(
        "sha256",
        Buffer.from(authSecret()),
        Buffer.from("opencontext-webhook-secret-salt-v1"),
        Buffer.from("opencontext-webhook-endpoint-key-v1"),
        32,
      ),
    );
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const ciphertext = Buffer.concat([cipher.update(raw, "utf8"), cipher.final()]);
    const legacy = [
      "v1",
      iv.toString("base64url"),
      cipher.getAuthTag().toString("base64url"),
      ciphertext.toString("base64url"),
    ].join(".");
    expect(decryptWebhookSecret(legacy)).toBe(raw);
  });

  it("never stores plaintext signing secrets in the database", async () => {
    const owner = await createUser();
    const workspace = await createWorkspace(owner.id, "Secure Webhooks");
    if (workspace.kind !== "OK") throw new Error("workspace creation failed");
    const endpoint = await createEndpoint(workspace.workspace.id, owner.id);
    const row = await prisma.webhookEndpoint.findUniqueOrThrow({
      where: { id: endpoint.id },
    });
    expect(row.secretEncrypted).not.toContain(endpoint.secret);
    expect(decryptWebhookSecret(row.secretEncrypted)).toBe(endpoint.secret);
    expect(row.secretPrefix).toBe(endpoint.secret.slice(0, 12));
  });
});

describe("webhook transport security and signatures", () => {
  it("rejects localhost, cloud metadata, credentials, and private IPv6", async () => {
    await expect(resolveWebhookDestination("http://localhost/hook")).rejects.toThrow();
    await expect(resolveWebhookDestination("http://169.254.169.254/latest/meta-data")).rejects.toThrow();
    await expect(resolveWebhookDestination("https://user:pass@example.com/hook")).rejects.toThrow();
    await expect(resolveWebhookDestination("http://[::1]/hook")).rejects.toThrow();
    await expect(resolveWebhookDestination("http://[fd00::1]/hook")).rejects.toThrow();
  });

  it("emits the documented HMAC over timestamp.body", () => {
    const body = JSON.stringify({ event: "job.completed", jobId: "job_1" });
    const timestampSec = 1_750_000_000;
    const secret = "whsec_signing_secret";
    const headers = buildWebhookHeaders({
      event: "job.completed",
      deliveryId: "delivery_1",
      secret,
      body,
      timestampSec,
    });
    const expected = `sha256=${createHmac("sha256", secret)
      .update(`${timestampSec}.${body}`)
      .digest("hex")}`;
    expect(headers["X-OpenContext-Signature"]).toBe(expected);
    expect(signWebhookBody(body, secret, timestampSec)).toBe(expected);
    expect(headers["X-OpenContext-Event"]).toBe("job.completed");
    expect(headers["X-OpenContext-Delivery"]).toBe("delivery_1");
    expect(headers["X-OpenContext-Timestamp"]).toBe(String(timestampSec));
  });

  it("stops a slow oversized webhook response at the snippet limit", async () => {
    const server = createServer((_request, response) => {
      response.writeHead(200, { "Content-Type": "text/plain" });
      const chunk = Buffer.alloc(1_024, 97);
      const timer = setInterval(() => response.write(chunk), 5);
      response.once("close", () => clearInterval(timer));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("server did not bind");
      const response = await sendPinnedWebhookRequest(
        new URL(`http://127.0.0.1:${address.port}/hook`),
        { address: "127.0.0.1", family: 4 },
        { "Content-Type": "application/json" },
        "{}",
      );
      expect(response.statusCode).toBe(200);
      expect(Buffer.byteLength(response.bodySnippet)).toBeLessThanOrEqual(4 * 1_024);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
});

describe("terminal webhook delivery", () => {
  it("is idempotent for repeated terminal completion notifications", async () => {
    const owner = await createUser();
    const workspace = await createWorkspace(owner.id, "Delivery");
    if (workspace.kind !== "OK") throw new Error("workspace creation failed");
    await createEndpoint(workspace.workspace.id, owner.id);
    const job = await prisma.job.create({
      data: {
        userId: owner.id,
        workspaceId: workspace.workspace.id,
        displayName: "finished.mp4",
        status: "COMPLETED",
        detailLevel: "HIGH",
        completedAt: new Date(),
        stageStates: initialStageStates(),
      },
    });
    const transport = successfulTransport();

    expect(await enqueueTerminalWebhookDeliveries(job, transport)).toBe(1);
    await vi.waitFor(async () => {
      expect(
        (await prisma.webhookDelivery.findFirstOrThrow({ where: { jobId: job.id } }))
          .status,
      ).toBe("DELIVERED");
    });
    expect(await enqueueTerminalWebhookDeliveries(job, transport)).toBe(0);
    expect(transport.request).toHaveBeenCalledTimes(1);
    expect(await prisma.webhookDelivery.count({ where: { jobId: job.id } })).toBe(1);
    const delivery = await prisma.webhookDelivery.findFirstOrThrow({
      where: { jobId: job.id },
    });
    expect(delivery.status).toBe("DELIVERED");
    expect(delivery.attempts).toBe(1);
    expect(delivery.lastHttpStatus).toBe(204);
  });

  it("uses escalating backoff and terminally fails after five attempts", async () => {
    const owner = await createUser();
    const workspace = await createWorkspace(owner.id, "Retry");
    if (workspace.kind !== "OK") throw new Error("workspace creation failed");
    await createEndpoint(workspace.workspace.id, owner.id);
    const job = await prisma.job.create({
      data: {
        userId: owner.id,
        workspaceId: workspace.workspace.id,
        displayName: "retry.mp4",
        status: "FAILED",
        stageStates: initialStageStates(),
      },
    });
    const transport: WebhookTransport = {
      resolve: vi.fn(async () => ({ address: "93.184.216.34", family: 4 as const })),
      request: vi.fn(async () => ({ statusCode: 503, bodySnippet: "" })),
    };
    const before = Date.now();
    await enqueueTerminalWebhookDeliveries(job, transport);
    await vi.waitFor(async () => {
      expect(
        (await prisma.webhookDelivery.findFirstOrThrow({ where: { jobId: job.id } }))
          .attempts,
      ).toBe(1);
    });
    let delivery = await prisma.webhookDelivery.findFirstOrThrow({
      where: { jobId: job.id },
    });
    expect(delivery.status).toBe("PENDING");
    expect(delivery.attempts).toBe(1);
    expect(delivery.nextAttemptAt!.getTime()).toBeGreaterThanOrEqual(before + 55_000);

    for (let attempt = 2; attempt <= 5; attempt += 1) {
      await prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: { nextAttemptAt: new Date(0) },
      });
      await dispatchWebhookDeliveries({ deliveryIds: [delivery.id], transport });
      delivery = await prisma.webhookDelivery.findUniqueOrThrow({
        where: { id: delivery.id },
      });
    }
    expect(delivery.attempts).toBe(5);
    expect(delivery.status).toBe("FAILED");
    expect(delivery.nextAttemptAt).toBeNull();
    expect(delivery.lastHttpStatus).toBe(503);
    expect(transport.request).toHaveBeenCalledTimes(5);
  });

  it("keeps job completion successful when webhook preparation fails", async () => {
    const owner = await createUser();
    const workspace = await createWorkspace(owner.id, "Best Effort");
    if (workspace.kind !== "OK") throw new Error("workspace creation failed");
    const endpoint = await createEndpoint(workspace.workspace.id, owner.id);
    await prisma.webhookEndpoint.update({
      where: { id: endpoint.id },
      data: { url: "http://127.0.0.1/private" },
    });
    const job = await createQueuedJob(owner.id);
    await prisma.job.update({
      where: { id: job.id },
      data: { workspaceId: workspace.workspace.id },
    });
    const claimed = await claimJob({ workerId: "worker-a" });
    const stages = (claimed!.stageStates as Array<Record<string, unknown>>).map(
      (stage) => ({ ...stage, status: "SUCCEEDED" }),
    );
    await prisma.job.update({ where: { id: job.id }, data: { stageStates: stages } });

    await expect(completeJob(job.id, "worker-a")).resolves.toMatchObject({
      kind: "OK",
      job: { status: "COMPLETED" },
    });
    await vi.waitFor(async () => {
      expect(
        (await prisma.webhookDelivery.findFirstOrThrow({ where: { jobId: job.id } }))
          .attempts,
      ).toBe(1);
    });
    const delivery = await prisma.webhookDelivery.findFirstOrThrow({
      where: { jobId: job.id },
    });
    expect(delivery.status).toBe("PENDING");
    expect(delivery.attempts).toBe(1);
    expect(delivery.lastError).toContain("Private network URLs are not allowed");
  });

  it("uses the job retry generation in the idempotency key", async () => {
    const owner = await createUser();
    const workspace = await createWorkspace(owner.id, "Retry generations");
    if (workspace.kind !== "OK") throw new Error("workspace creation failed");
    await createEndpoint(workspace.workspace.id, owner.id);
    const job = await prisma.job.create({
      data: {
        userId: owner.id,
        workspaceId: workspace.workspace.id,
        displayName: "retried.mp4",
        status: "COMPLETED",
        retryCount: 2,
        completedAt: new Date(),
        stageStates: initialStageStates(),
      },
    });
    const transport = successfulTransport();
    await enqueueTerminalWebhookDeliveries(job, transport);
    await vi.waitFor(() => expect(transport.request).toHaveBeenCalledTimes(1));
    const delivery = await prisma.webhookDelivery.findFirstOrThrow({
      where: { jobId: job.id },
    });
    expect(delivery.eventKey).toContain(`:${job.id}:2:job.completed`);
  });

  it("fails a deleted-job delivery instead of morphing it into a test event", async () => {
    const owner = await createUser();
    const workspace = await createWorkspace(owner.id, "Deleted job");
    if (workspace.kind !== "OK") throw new Error("workspace creation failed");
    const endpoint = await createEndpoint(workspace.workspace.id, owner.id);
    const job = await createQueuedJob(owner.id);
    const delivery = await prisma.webhookDelivery.create({
      data: {
        endpointId: endpoint.id,
        jobId: job.id,
        eventType: "job.failed",
        eventKey: `${endpoint.id}:${job.id}:0:job.failed`,
        nextAttemptAt: new Date(0),
      },
    });
    await prisma.job.delete({ where: { id: job.id } });
    const transport = successfulTransport();
    const result = await dispatchWebhookDeliveries({
      deliveryIds: [delivery.id],
      transport,
    });
    expect(result.failed).toBe(1);
    expect(transport.request).not.toHaveBeenCalled();
    const updated = await prisma.webhookDelivery.findUniqueOrThrow({
      where: { id: delivery.id },
    });
    expect(updated).toMatchObject({
      status: "FAILED",
      lastError: "Source job was deleted",
    });
  });
});

describe("workspace webhook RBAC and tenant isolation", () => {
  it("allows owners/admins and denies members from another tenant", async () => {
    const owner = await createUser();
    const admin = await createUser();
    const member = await createUser();
    const otherOwner = await createUser();
    const first = await createWorkspace(owner.id, "First Tenant");
    const second = await createWorkspace(otherOwner.id, "Second Tenant");
    if (first.kind !== "OK" || second.kind !== "OK") {
      throw new Error("workspace creation failed");
    }
    expect(
      (await addWorkspaceMember(first.workspace.id, owner.id, admin.email, "ADMIN")).kind,
    ).toBe("OK");
    expect(
      (await addWorkspaceMember(first.workspace.id, owner.id, member.email, "VIEWER")).kind,
    ).toBe("OK");

    expect(
      (await createWorkspaceWebhookEndpoint(first.workspace.id, admin.id, {
        name: "Admin hook",
        url: "https://93.184.216.34/admin",
        events: ["job.completed"],
      })).kind,
    ).toBe("OK");
    expect(
      (await listWorkspaceWebhookEndpoints(first.workspace.id, member.id)).kind,
    ).toBe("FORBIDDEN");
    expect(
      (await listWorkspaceWebhookEndpoints(first.workspace.id, otherOwner.id)).kind,
    ).toBe("NOT_FOUND");

    const endpoint = await createEndpoint(first.workspace.id, owner.id);
    expect(
      (await updateWorkspaceWebhookEndpoint(
        second.workspace.id,
        otherOwner.id,
        endpoint.id,
        { enabled: false },
      )).kind,
    ).toBe("NOT_FOUND");
  });

  it("enforces session authorization on route handlers", async () => {
    const owner = await createUser();
    const member = await createUser();
    const workspace = await createWorkspace(owner.id, "Route RBAC");
    if (workspace.kind !== "OK") throw new Error("workspace creation failed");
    await addWorkspaceMember(workspace.workspace.id, owner.id, member.email, "VIEWER");

    asUser(owner.id);
    const createdResponse = await endpointsPost(
      new Request(`http://test.local/api/workspaces/${workspace.workspace.id}/webhooks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Owner hook",
          url: "https://93.184.216.34/owner",
          events: ["job.completed"],
        }),
      }),
      routeContext(workspace.workspace.id),
    );
    expect(createdResponse.status).toBe(201);
    const created = (await createdResponse.json()) as {
      endpoint: { id: string };
      secret: string;
    };
    expect(created.secret).toMatch(/^whsec_/);

    asUser(member.id);
    const listResponse = await endpointsGet(
      new Request(`http://test.local/api/workspaces/${workspace.workspace.id}/webhooks`),
      routeContext(workspace.workspace.id),
    );
    expect(listResponse.status).toBe(403);
    const patchResponse = await endpointPatch(
      new Request(
        `http://test.local/api/workspaces/${workspace.workspace.id}/webhooks/${created.endpoint.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled: false }),
        },
      ),
      routeContext(workspace.workspace.id, created.endpoint.id),
    );
    expect(patchResponse.status).toBe(403);
  });
});
