import type {
  ConnectorExportResponse,
  GitHubConnectorAction,
  JobDetail,
} from "@kylosonic/opencontext-schemas";
import { getJob } from "@/server/jobs";
import { canAccessWorkspace, hasWorkspacePermission } from "@/server/workspaces";
import { buildConnectorBrief, connectorBriefTitle } from "./brief";
import {
  workspaceConnectorWithSecret,
  type GitHubConnectorConfig,
  type LinearConnectorConfig,
} from "./config";
import {
  ConnectorProviderError,
  exportGithub,
  exportLinear,
  type ConnectorFetch,
} from "./providers";

export type ConnectorExportResult =
  | { kind: "NOT_FOUND" }
  | { kind: "FORBIDDEN" }
  | { kind: "NOT_READY" }
  | { kind: "NOT_CONFIGURED" }
  | { kind: "PROVIDER_ERROR"; message: string }
  | { kind: "OK"; result: ConnectorExportResponse };

async function accessibleTerminalJob(
  jobId: string,
  userId: string,
): Promise<
  JobDetail | "NOT_FOUND" | "FORBIDDEN" | "NOT_READY" | "NOT_CONFIGURED"
> {
  const access = await getJob(jobId, userId);
  if (access.kind !== "OK") return access.kind;
  if (access.job.status !== "COMPLETED" && access.job.status !== "PARTIAL") {
    return "NOT_READY";
  }
  if (!access.job.workspaceId) return "NOT_CONFIGURED";
  if (
    !(await canAccessWorkspace(access.job.workspaceId, userId)) ||
    !(await hasWorkspacePermission(
      access.job.workspaceId,
      userId,
      "connectors:export",
    ))
  ) {
    return "FORBIDDEN";
  }
  return access.job;
}

function errorResult(error: unknown): ConnectorExportResult {
  return {
    kind: "PROVIDER_ERROR",
    message:
      error instanceof ConnectorProviderError
        ? `${error.message}; verify the workspace connector credentials and permissions.`
        : "The connector request failed; verify the workspace configuration.",
  };
}

export async function exportJobToGithub(
  jobId: string,
  userId: string,
  action: GitHubConnectorAction,
  fetchImpl: ConnectorFetch = fetch,
): Promise<ConnectorExportResult> {
  const job = await accessibleTerminalJob(jobId, userId);
  if (typeof job === "string") return { kind: job };
  const connector = await workspaceConnectorWithSecret(job.workspaceId!, "GITHUB");
  if (connector.kind !== "OK") return { kind: "NOT_CONFIGURED" };
  try {
    const brief = await buildConnectorBrief(job);
    return {
      kind: "OK",
      result: await exportGithub(
        fetchImpl,
        connector.config as GitHubConnectorConfig,
        connector.token,
        action,
        connectorBriefTitle(job),
        brief,
      ),
    };
  } catch (error) {
    return errorResult(error);
  }
}

export async function exportJobToLinear(
  jobId: string,
  userId: string,
  fetchImpl: ConnectorFetch = fetch,
): Promise<ConnectorExportResult> {
  const job = await accessibleTerminalJob(jobId, userId);
  if (typeof job === "string") return { kind: job };
  const connector = await workspaceConnectorWithSecret(job.workspaceId!, "LINEAR");
  if (connector.kind !== "OK") return { kind: "NOT_CONFIGURED" };
  try {
    const brief = await buildConnectorBrief(job);
    return {
      kind: "OK",
      result: await exportLinear(
        fetchImpl,
        connector.config as LinearConnectorConfig,
        connector.token,
        connectorBriefTitle(job),
        brief,
      ),
    };
  } catch (error) {
    return errorResult(error);
  }
}
