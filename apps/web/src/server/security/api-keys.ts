import { createHash, randomBytes } from "node:crypto";
import {
  API_KEY_SCOPES,
  ApiKeyCreateRequestSchema,
  type ApiKeyCreateRequest,
  type ApiKeyScope,
  type ApiKeySummary,
} from "@kylosonic/opencontext-schemas";
import { prisma } from "@/server/db/prisma";
import { hasWorkspacePermission } from "@/server/workspaces/roles";

const MAX_ACTIVE_KEYS_PER_SCOPE = 20;
const LAST_USED_UPDATE_INTERVAL_MS = 60_000;
const MAX_EXPIRY_MS = 365 * 24 * 60 * 60_000;
const API_KEY_PATTERN = /^oc_live_[A-Za-z0-9_-]{32,256}$/;
const SCOPE_SET = new Set<string>(API_KEY_SCOPES);

export interface ApiKeyPrincipal {
  userId: string;
  apiKeyId: string;
  workspaceId: string | null;
  scopes: ApiKeyScope[];
}

function hashApiKey(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

function normalizeName(raw: string): string | null {
  const cleaned = raw.trim().replace(/\s+/g, " ");
  return cleaned && cleaned.length <= 80 ? cleaned : null;
}

function parseScopes(raw: unknown): ApiKeyScope[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (scope): scope is ApiKeyScope =>
      typeof scope === "string" && SCOPE_SET.has(scope),
  );
}

function serializeApiKey(row: {
  id: string;
  name: string;
  prefix: string;
  scopes: unknown;
  workspaceId: string | null;
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  createdAt: Date;
}): ApiKeySummary {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: parseScopes(row.scopes),
    workspaceId: row.workspaceId,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function isApiKeyBearer(request: Request): boolean {
  const header = request.headers.get("authorization")?.trim() ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return Boolean(match && API_KEY_PATTERN.test(match[1]));
}

/** API-key authentication fails closed on revoked, expired, or detached scopes. */
export async function authenticateApiKey(
  request: Request,
): Promise<ApiKeyPrincipal | null> {
  const header = request.headers.get("authorization")?.trim() ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  const rawToken = match?.[1];
  if (!rawToken || !API_KEY_PATTERN.test(rawToken)) return null;

  const now = new Date();
  const row = await prisma.apiKey.findFirst({
    where: {
      tokenHash: hashApiKey(rawToken),
      revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    select: {
      id: true,
      userId: true,
      workspaceId: true,
      scopes: true,
      lastUsedAt: true,
    },
  });
  if (!row) return null;

  if (row.workspaceId) {
    const membership = await prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: row.workspaceId,
          userId: row.userId,
        },
      },
      select: { userId: true },
    });
    if (!membership) return null;
  }

  if (
    !row.lastUsedAt ||
    now.getTime() - row.lastUsedAt.getTime() >= LAST_USED_UPDATE_INTERVAL_MS
  ) {
    void prisma.apiKey
      .updateMany({
        where: {
          id: row.id,
          OR: [
            { lastUsedAt: null },
            {
              lastUsedAt: {
                lte: new Date(now.getTime() - LAST_USED_UPDATE_INTERVAL_MS),
              },
            },
          ],
        },
        data: { lastUsedAt: now },
      })
      .catch(() => undefined);
  }

  return {
    userId: row.userId,
    apiKeyId: row.id,
    workspaceId: row.workspaceId,
    scopes: parseScopes(row.scopes),
  };
}

export function hasApiKeyScope(
  principal: Pick<ApiKeyPrincipal, "scopes">,
  required: ApiKeyScope,
): boolean {
  return principal.scopes.includes(required);
}

export function apiKeyWorkspaceAllows(
  principal: Pick<ApiKeyPrincipal, "workspaceId">,
  workspaceId: string | null,
): boolean {
  return principal.workspaceId === workspaceId;
}

export type CreateApiKeyResult =
  | { kind: "NOT_FOUND" }
  | { kind: "FORBIDDEN" }
  | { kind: "INVALID" }
  | { kind: "LIMIT_REACHED" }
  | { kind: "OK"; apiKey: ApiKeySummary; token: string };

export async function createApiKey(
  userId: string,
  workspaceId: string | null,
  input: ApiKeyCreateRequest,
): Promise<CreateApiKeyResult> {
  if (workspaceId) {
    const membership = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { userId: true },
    });
    if (!membership) return { kind: "NOT_FOUND" };
    if (!(await hasWorkspacePermission(workspaceId, userId, "apikeys:manage"))) {
      return { kind: "FORBIDDEN" };
    }
  }

  const parsed = ApiKeyCreateRequestSchema.safeParse(input);
  const name = parsed.success ? normalizeName(parsed.data.name) : null;
  if (!parsed.success || !name) return { kind: "INVALID" };

  const now = Date.now();
  const expiresAt = parsed.data.expiresAt
    ? new Date(parsed.data.expiresAt)
    : null;
  if (
    expiresAt &&
    (expiresAt.getTime() <= now || expiresAt.getTime() > now + MAX_EXPIRY_MS)
  ) {
    return { kind: "INVALID" };
  }

  const activeCount = await prisma.apiKey.count({
    where: {
      userId,
      workspaceId,
      revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date(now) } }],
    },
  });
  if (activeCount >= MAX_ACTIVE_KEYS_PER_SCOPE) {
    return { kind: "LIMIT_REACHED" };
  }

  const rawToken = `oc_live_${randomBytes(32).toString("base64url")}`;
  const created = await prisma.apiKey.create({
    data: {
      userId,
      workspaceId,
      name,
      prefix: rawToken.slice(0, 12),
      tokenHash: hashApiKey(rawToken),
      scopes: parsed.data.scopes,
      expiresAt,
    },
  });
  return {
    kind: "OK",
    token: rawToken,
    apiKey: serializeApiKey(created),
  };
}

export type ListApiKeysResult =
  | { kind: "NOT_FOUND" }
  | { kind: "FORBIDDEN" }
  | { kind: "OK"; apiKeys: ApiKeySummary[] };

export async function listApiKeys(
  userId: string,
  workspaceId: string | null,
): Promise<ListApiKeysResult> {
  if (workspaceId) {
    const membership = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { userId: true },
    });
    if (!membership) return { kind: "NOT_FOUND" };
    if (!(await hasWorkspacePermission(workspaceId, userId, "apikeys:manage"))) {
      return { kind: "FORBIDDEN" };
    }
  }

  const rows = await prisma.apiKey.findMany({
    where: workspaceId
      ? { workspaceId, revokedAt: null }
      : { userId, workspaceId: null, revokedAt: null },
    orderBy: { createdAt: "desc" },
  });
  return { kind: "OK", apiKeys: rows.map(serializeApiKey) };
}

export type RevokeApiKeyResult =
  | { kind: "NOT_FOUND" }
  | { kind: "FORBIDDEN" }
  | { kind: "OK" };

export async function revokeApiKey(
  userId: string,
  workspaceId: string | null,
  apiKeyId: string,
): Promise<RevokeApiKeyResult> {
  if (workspaceId) {
    const membership = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { userId: true },
    });
    if (!membership) return { kind: "NOT_FOUND" };
    if (!(await hasWorkspacePermission(workspaceId, userId, "apikeys:manage"))) {
      return { kind: "FORBIDDEN" };
    }
  }

  const key = await prisma.apiKey.findFirst({
    where: workspaceId
      ? { id: apiKeyId, workspaceId }
      : { id: apiKeyId, userId, workspaceId: null },
    select: { id: true },
  });
  if (!key) return { kind: "NOT_FOUND" };
  await prisma.apiKey.update({
    where: { id: key.id },
    data: { revokedAt: new Date() },
  });
  return { kind: "OK" };
}
