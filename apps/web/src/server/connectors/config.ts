import type {
  ConnectorConfigInput,
  ConnectorSummary,
} from "@kylosonic/opencontext-schemas";
import { prisma } from "@/server/db/prisma";
import { hasWorkspacePermission } from "@/server/workspaces/roles";
import {
  decryptConnectorSecret,
  encryptConnectorSecret,
} from "./encryption";

export interface GitHubConnectorConfig {
  repo: string;
  defaultIssueNumber?: number;
}

export interface LinearConnectorConfig {
  teamId: string;
}

export type ConnectorConfig = GitHubConnectorConfig | LinearConnectorConfig;

function summary(row: {
  id: string;
  workspaceId: string;
  provider: "GITHUB" | "LINEAR" | "SLACK";
  configJson: unknown;
  secretPrefix: string;
  createdAt: Date;
  updatedAt: Date;
}): ConnectorSummary {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    provider: row.provider,
    config:
      typeof row.configJson === "object" &&
      row.configJson !== null &&
      !Array.isArray(row.configJson)
        ? (row.configJson as Record<string, unknown>)
        : {},
    secretPrefix: row.secretPrefix,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function canManage(workspaceId: string, actorId: string) {
  const membership = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: actorId } },
    select: { userId: true },
  });
  if (!membership) return "NOT_FOUND" as const;
  return (await hasWorkspacePermission(workspaceId, actorId, "connectors:manage"))
    ? ("OK" as const)
    : ("FORBIDDEN" as const);
}

export async function listWorkspaceConnectors(
  workspaceId: string,
  actorId: string,
): Promise<
  | { kind: "NOT_FOUND" }
  | { kind: "FORBIDDEN" }
  | { kind: "OK"; connectors: ConnectorSummary[] }
> {
  const access = await canManage(workspaceId, actorId);
  if (access !== "OK") return { kind: access };
  const rows = await prisma.workspaceConnector.findMany({
    where: { workspaceId },
    orderBy: { provider: "asc" },
  });
  return { kind: "OK", connectors: rows.map(summary) };
}

export async function upsertWorkspaceConnector(
  workspaceId: string,
  actorId: string,
  input: ConnectorConfigInput,
): Promise<
  | { kind: "NOT_FOUND" }
  | { kind: "FORBIDDEN" }
  | { kind: "OK"; connector: ConnectorSummary }
> {
  const access = await canManage(workspaceId, actorId);
  if (access !== "OK") return { kind: access };
  const { token, provider, ...configuration } = input;
  const row = await prisma.workspaceConnector.upsert({
    where: { workspaceId_provider: { workspaceId, provider } },
    create: {
      workspaceId,
      provider,
      configJson: configuration,
      secretEncrypted: encryptConnectorSecret(token),
      secretPrefix: token.slice(0, 8),
      createdById: actorId,
    },
    update: {
      configJson: configuration,
      secretEncrypted: encryptConnectorSecret(token),
      secretPrefix: token.slice(0, 8),
      createdById: actorId,
    },
  });
  return { kind: "OK", connector: summary(row) };
}

export async function deleteWorkspaceConnector(
  workspaceId: string,
  actorId: string,
  provider: "GITHUB" | "LINEAR" | "SLACK",
): Promise<{ kind: "NOT_FOUND" | "FORBIDDEN" | "OK" }> {
  const access = await canManage(workspaceId, actorId);
  if (access !== "OK") return { kind: access };
  const deleted = await prisma.workspaceConnector.deleteMany({
    where: { workspaceId, provider },
  });
  return { kind: deleted.count > 0 ? "OK" : "NOT_FOUND" };
}

export async function workspaceConnectorWithSecret(
  workspaceId: string,
  provider: "GITHUB" | "LINEAR",
): Promise<
  | { kind: "NOT_CONFIGURED" }
  | {
      kind: "OK";
      config: ConnectorConfig;
      token: string;
    }
> {
  const row = await prisma.workspaceConnector.findUnique({
    where: { workspaceId_provider: { workspaceId, provider } },
  });
  if (!row || !row.configJson || typeof row.configJson !== "object") {
    return { kind: "NOT_CONFIGURED" };
  }
  return {
    kind: "OK",
    config: row.configJson as unknown as ConnectorConfig,
    token: decryptConnectorSecret(row.secretEncrypted),
  };
}
