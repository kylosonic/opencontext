import { randomBytes } from "node:crypto";
import {
  WEBHOOK_EVENTS,
  WebhookEndpointCreateRequestSchema,
  WebhookEndpointUpdateRequestSchema,
  WebhookEventSchema,
  type WebhookEndpointSummary,
  type WebhookEvent,
} from "@kylosonic/opencontext-schemas";
import { prisma } from "@/server/db/prisma";
import { hasWorkspacePermission } from "@/server/workspaces/roles";
import { encryptWebhookSecret } from "./encryption";
import { resolveWebhookDestination } from "./transport";

const MAX_ACTIVE_ENDPOINTS = 20;
const EVENT_SET = new Set<string>(WEBHOOK_EVENTS);

function parseEvents(raw: unknown): WebhookEvent[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (event): event is WebhookEvent =>
      typeof event === "string" && EVENT_SET.has(event),
  );
}

export function serializeWebhookEndpoint(row: {
  id: string;
  name: string;
  url: string;
  secretPrefix: string;
  events: unknown;
  enabled: boolean;
  workspaceId: string | null;
  createdAt: Date;
  updatedAt: Date;
}): WebhookEndpointSummary {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    secretPrefix: row.secretPrefix,
    events: parseEvents(row.events),
    enabled: row.enabled,
    workspaceId: row.workspaceId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function canManage(workspaceId: string, userId: string): Promise<boolean> {
  return hasWorkspacePermission(workspaceId, userId, "webhooks:manage");
}

export type CreateWebhookEndpointResult =
  | { kind: "NOT_FOUND" }
  | { kind: "FORBIDDEN" }
  | { kind: "INVALID"; message: string }
  | { kind: "LIMIT_REACHED" }
  | {
      kind: "OK";
      endpoint: WebhookEndpointSummary;
      secret: string;
    };

export async function createWorkspaceWebhookEndpoint(
  workspaceId: string,
  actorId: string,
  input: unknown,
): Promise<CreateWebhookEndpointResult> {
  const membership = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: actorId } },
    select: { userId: true },
  });
  if (!membership) return { kind: "NOT_FOUND" };
  if (!(await canManage(workspaceId, actorId))) {
    return { kind: "FORBIDDEN" };
  }
  const parsed = WebhookEndpointCreateRequestSchema.safeParse(input);
  if (!parsed.success) {
    return { kind: "INVALID", message: "Provide a name, public HTTPS URL, and event" };
  }

  let destination: URL;
  try {
    destination = await resolveWebhookDestination(parsed.data.url);
  } catch (error) {
    return {
      kind: "INVALID",
      message:
        error instanceof Error
          ? error.message
          : "Webhook URL must resolve to a public address",
    };
  }

  const count = await prisma.webhookEndpoint.count({
    where: { workspaceId, enabled: true },
  });
  if (count >= MAX_ACTIVE_ENDPOINTS) return { kind: "LIMIT_REACHED" };

  const secret = `whsec_${randomBytes(32).toString("base64url")}`;
  const created = await prisma.webhookEndpoint.create({
    data: {
      userId: actorId,
      workspaceId,
      name: parsed.data.name.trim(),
      url: destination.href,
      secretEncrypted: encryptWebhookSecret(secret),
      secretPrefix: secret.slice(0, 12),
      events: parsed.data.events,
      enabled: parsed.data.enabled,
    },
  });
  return {
    kind: "OK",
    secret,
    endpoint: serializeWebhookEndpoint(created),
  };
}

export type ListWebhookEndpointsResult =
  | { kind: "NOT_FOUND" }
  | { kind: "FORBIDDEN" }
  | { kind: "OK"; endpoints: WebhookEndpointSummary[] };

export async function listWorkspaceWebhookEndpoints(
  workspaceId: string,
  actorId: string,
): Promise<ListWebhookEndpointsResult> {
  const membership = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: actorId } },
    select: { userId: true },
  });
  if (!membership) return { kind: "NOT_FOUND" };
  if (!(await canManage(workspaceId, actorId))) {
    return { kind: "FORBIDDEN" };
  }
  const rows = await prisma.webhookEndpoint.findMany({
    where: { workspaceId },
    orderBy: { createdAt: "desc" },
  });
  return { kind: "OK", endpoints: rows.map(serializeWebhookEndpoint) };
}

export type UpdateWebhookEndpointResult =
  | { kind: "NOT_FOUND" }
  | { kind: "FORBIDDEN" }
  | { kind: "INVALID"; message: string }
  | { kind: "OK"; endpoint: WebhookEndpointSummary };

export async function updateWorkspaceWebhookEndpoint(
  workspaceId: string,
  actorId: string,
  endpointId: string,
  input: unknown,
): Promise<UpdateWebhookEndpointResult> {
  const membership = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: actorId } },
    select: { userId: true },
  });
  if (!membership) return { kind: "NOT_FOUND" };
  if (!(await canManage(workspaceId, actorId))) {
    return { kind: "FORBIDDEN" };
  }
  const existing = await prisma.webhookEndpoint.findFirst({
    where: { id: endpointId, workspaceId },
  });
  if (!existing) return { kind: "NOT_FOUND" };

  const parsed = WebhookEndpointUpdateRequestSchema.safeParse(input);
  if (!parsed.success) {
    return { kind: "INVALID", message: "Provide at least one valid webhook field" };
  }
  let url = existing.url;
  if (parsed.data.url !== undefined) {
    try {
      url = (await resolveWebhookDestination(parsed.data.url)).href;
    } catch (error) {
      return {
        kind: "INVALID",
        message:
          error instanceof Error
            ? error.message
            : "Webhook URL must resolve to a public address",
      };
    }
  }
  if (parsed.data.events) {
    const unique = new Set(parsed.data.events);
    if (unique.size !== parsed.data.events.length) {
      return { kind: "INVALID", message: "Webhook events must be unique" };
    }
  }

  const updated = await prisma.webhookEndpoint.update({
    where: { id: existing.id },
    data: {
      ...(parsed.data.name !== undefined ? { name: parsed.data.name.trim() } : {}),
      ...(parsed.data.url !== undefined ? { url } : {}),
      ...(parsed.data.events !== undefined ? { events: parsed.data.events } : {}),
      ...(parsed.data.enabled !== undefined ? { enabled: parsed.data.enabled } : {}),
    },
  });
  return { kind: "OK", endpoint: serializeWebhookEndpoint(updated) };
}

export type DeleteWebhookEndpointResult =
  | { kind: "NOT_FOUND" }
  | { kind: "FORBIDDEN" }
  | { kind: "OK" };

export async function deleteWorkspaceWebhookEndpoint(
  workspaceId: string,
  actorId: string,
  endpointId: string,
): Promise<DeleteWebhookEndpointResult> {
  const membership = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: actorId } },
    select: { userId: true },
  });
  if (!membership) return { kind: "NOT_FOUND" };
  if (!(await canManage(workspaceId, actorId))) {
    return { kind: "FORBIDDEN" };
  }
  const deleted = await prisma.webhookEndpoint.deleteMany({
    where: { id: endpointId, workspaceId },
  });
  return deleted.count > 0 ? { kind: "OK" } : { kind: "NOT_FOUND" };
}

export async function workspaceWebhookEndpoint(
  workspaceId: string,
  actorId: string,
  endpointId: string,
): Promise<
  | { kind: "NOT_FOUND" }
  | { kind: "FORBIDDEN" }
  | { kind: "OK"; endpoint: NonNullable<Awaited<ReturnType<typeof prisma.webhookEndpoint.findFirst>>> }
> {
  const membership = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: actorId } },
    select: { userId: true },
  });
  if (!membership) return { kind: "NOT_FOUND" };
  if (!(await canManage(workspaceId, actorId))) {
    return { kind: "FORBIDDEN" };
  }
  const endpoint = await prisma.webhookEndpoint.findFirst({
    where: { id: endpointId, workspaceId },
  });
  return endpoint ? { kind: "OK", endpoint } : { kind: "NOT_FOUND" };
}

export function parseStoredWebhookEvents(raw: unknown): WebhookEvent[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((event) => {
    const parsed = WebhookEventSchema.safeParse(event);
    return parsed.success ? [parsed.data] : [];
  });
}
