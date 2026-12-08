import { randomUUID } from "node:crypto";
import type { Job } from "@prisma/client";
import type { WebhookJobPayload } from "@kylosonic/opencontext-schemas";
import { prisma } from "@/server/db/prisma";
import { decryptWebhookSecret } from "./encryption";
import {
  parseStoredWebhookEvents,
  workspaceWebhookEndpoint,
} from "./endpoints";
import {
  buildWebhookHeaders,
  defaultWebhookTransport,
  type WebhookTransport,
} from "./transport";

const MAX_ATTEMPTS = 5;
const DISPATCH_LIMIT = 50;
const ATTEMPT_LEASE_MS = 30_000;
const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];

function terminalEvent(job: Job): WebhookJobPayload["event"] | null {
  if (job.status === "COMPLETED") return "job.completed";
  if (job.status === "PARTIAL") return "job.partial";
  if (job.status === "FAILED") return "job.failed";
  return null;
}

function appUrl(): string {
  const configured =
    process.env.APP_BASE_URL?.trim() || process.env.NEXT_PUBLIC_APP_URL?.trim();
  try {
    return new URL(configured || "http://localhost:3000").origin;
  } catch {
    return "http://localhost:3000";
  }
}

async function jobPayload(job: Job, event: WebhookJobPayload["event"]): Promise<WebhookJobPayload> {
  const [segments, observations, ocr] = await Promise.all([
    prisma.transcriptSegment.count({ where: { jobId: job.id } }),
    prisma.visualObservation.count({ where: { jobId: job.id } }),
    prisma.ocrObservation.count({ where: { jobId: job.id } }),
  ]);
  return {
    event,
    jobId: job.id,
    workspaceId: job.workspaceId,
    displayName: job.displayName,
    status: job.status,
    detailLevel: job.detailLevel,
    evidenceCount: segments + observations + ocr,
    completedAt: job.completedAt?.toISOString() ?? null,
    jobUrl: `${appUrl()}/app/jobs/${encodeURIComponent(job.id)}`,
  };
}

function safeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/[\r\n]+/g, " ").slice(0, 500);
}

/**
 * Create idempotent terminal-event deliveries for matching enabled endpoints.
 * Delivery failures never propagate into the worker completion response.
 */
export async function enqueueTerminalWebhookDeliveries(
  job: Job,
  transport: WebhookTransport = defaultWebhookTransport,
): Promise<number> {
  const event = terminalEvent(job);
  if (!event) return 0;
  const endpoints = await prisma.webhookEndpoint.findMany({
    where: {
      enabled: true,
      ...(job.workspaceId
        ? { workspaceId: job.workspaceId }
        : { userId: job.userId, workspaceId: null }),
    },
    select: { id: true, events: true },
  });
  const deliveryIds: string[] = [];
  for (const endpoint of endpoints) {
    if (!parseStoredWebhookEvents(endpoint.events).includes(event)) continue;
    const eventKey = `${endpoint.id}:${job.id}:${job.retryCount}:${event}`;
    const delivery = await prisma.webhookDelivery.upsert({
      where: { eventKey },
      create: {
        endpointId: endpoint.id,
        jobId: job.id,
        eventType: event,
        eventKey,
        nextAttemptAt: new Date(0),
      },
      update: {},
      select: { id: true, status: true },
    });
    if (delivery.status === "PENDING") deliveryIds.push(delivery.id);
  }
  if (deliveryIds.length > 0) {
    // The delivery rows are durable before this point. Never hold the worker
    // completion/failure response open for a customer-controlled endpoint.
    setImmediate(() => {
      void dispatchWebhookDeliveries({ deliveryIds, transport }).catch((error) => {
        console.error(
          "Immediate webhook dispatch failed; operations retry will recover:",
          safeError(error),
        );
      });
    });
  }
  return deliveryIds.length;
}

export interface DispatchWebhookOptions {
  deliveryIds?: string[];
  limit?: number;
  transport?: WebhookTransport;
}

export interface DispatchWebhookResult {
  attempted: number;
  delivered: number;
  retrying: number;
  failed: number;
}

/** Deliver due webhook rows with an atomic database lease per delivery. */
export async function dispatchWebhookDeliveries(
  options: DispatchWebhookOptions = {},
): Promise<DispatchWebhookResult> {
  const transport = options.transport ?? defaultWebhookTransport;
  const now = new Date();
  const rows = await prisma.webhookDelivery.findMany({
    where: {
      status: "PENDING",
      attempts: { lt: MAX_ATTEMPTS },
      ...(options.deliveryIds ? { id: { in: options.deliveryIds } } : {}),
      OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
      endpoint: { enabled: true },
    },
    include: { endpoint: true, job: true },
    orderBy: { createdAt: "asc" },
    take: Math.min(Math.max(options.limit ?? DISPATCH_LIMIT, 1), 100),
  });

  const result: DispatchWebhookResult = {
    attempted: 0,
    delivered: 0,
    retrying: 0,
    failed: 0,
  };
  for (const delivery of rows) {
    const claimed = await prisma.webhookDelivery.updateMany({
      where: {
        id: delivery.id,
        status: "PENDING",
        attempts: delivery.attempts,
        OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
      },
      data: { nextAttemptAt: new Date(now.getTime() + ATTEMPT_LEASE_MS) },
    });
    if (claimed.count === 0) continue;
    result.attempted += 1;

    const attempt = delivery.attempts + 1;
    const deliveryJob = delivery.job;
    if (delivery.eventType !== "webhook.test" && !deliveryJob) {
      await prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: {
          status: "FAILED",
          attempts: Math.max(attempt, 1),
          nextAttemptAt: null,
          lastError: "Source job was deleted",
        },
      });
      result.failed += 1;
      continue;
    }
    try {
      const secret = decryptWebhookSecret(delivery.endpoint.secretEncrypted);
      const payload =
        delivery.eventType === "webhook.test"
          ? {
              event: "webhook.test",
              endpointId: delivery.endpointId,
              message: "OpenContext webhook delivery test",
            }
          : await jobPayload(
              deliveryJob!,
              delivery.eventType as WebhookJobPayload["event"],
            );
      const body = JSON.stringify(payload);
      const timestampSec = Math.floor(now.getTime() / 1000);
      const target = await transport.resolve(new URL(delivery.endpoint.url));
      const response = await transport.request(
        new URL(delivery.endpoint.url),
        target,
        buildWebhookHeaders({
          event: delivery.eventType,
          deliveryId: delivery.id,
          secret,
          body,
          timestampSec,
        }),
        body,
      );
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new Error(`Webhook returned HTTP ${response.statusCode}`);
      }
      await prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: {
          status: "DELIVERED",
          attempts: attempt,
          nextAttemptAt: null,
          lastHttpStatus: response.statusCode,
          lastError: null,
          deliveredAt: new Date(),
        },
      });
      result.delivered += 1;
    } catch (error) {
      const exhausted = attempt >= MAX_ATTEMPTS;
      const lastHttpStatus = Number(
        /HTTP (\d{3})/.exec(safeError(error))?.[1] ?? 0,
      ) || null;
      await prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: {
          status: exhausted ? "FAILED" : "PENDING",
          attempts: attempt,
          nextAttemptAt: exhausted
            ? null
            : new Date(now.getTime() + RETRY_DELAYS_MS[attempt - 1]!),
          lastHttpStatus,
          lastError: safeError(error),
          deliveredAt: null,
        },
      });
      if (exhausted) result.failed += 1;
      else result.retrying += 1;
    }
  }
  return result;
}

export type TestWebhookDeliveryResult =
  | { kind: "NOT_FOUND" }
  | { kind: "FORBIDDEN" }
  | { kind: "OK"; delivery: NonNullable<Awaited<ReturnType<typeof prisma.webhookDelivery.findUnique>>> };

export async function sendWorkspaceWebhookTest(
  workspaceId: string,
  actorId: string,
  endpointId: string,
  transport: WebhookTransport = defaultWebhookTransport,
): Promise<TestWebhookDeliveryResult> {
  const endpoint = await workspaceWebhookEndpoint(workspaceId, actorId, endpointId);
  if (endpoint.kind !== "OK") return endpoint;
  const testId = randomUUID();
  const delivery = await prisma.webhookDelivery.create({
    data: {
      endpointId,
      jobId: null,
      eventType: "webhook.test",
      eventKey: `${endpointId}:test:${testId}`,
      nextAttemptAt: new Date(0),
    },
  });
  await dispatchWebhookDeliveries({
    deliveryIds: [delivery.id],
    transport,
  });
  const updated = await prisma.webhookDelivery.findUniqueOrThrow({
    where: { id: delivery.id },
  });
  return { kind: "OK", delivery: updated };
}

export type ListWebhookDeliveriesResult =
  | { kind: "NOT_FOUND" }
  | { kind: "FORBIDDEN" }
  | {
      kind: "OK";
      deliveries: Array<
        NonNullable<Awaited<ReturnType<typeof prisma.webhookDelivery.findFirst>>>
      >;
    };

export async function listWorkspaceWebhookDeliveries(
  workspaceId: string,
  actorId: string,
  endpointId: string,
): Promise<ListWebhookDeliveriesResult> {
  const endpoint = await workspaceWebhookEndpoint(workspaceId, actorId, endpointId);
  if (endpoint.kind !== "OK") return endpoint;
  const deliveries = await prisma.webhookDelivery.findMany({
    where: { endpointId },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  return { kind: "OK", deliveries };
}
