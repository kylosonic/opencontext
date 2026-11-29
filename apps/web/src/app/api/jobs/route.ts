import { z } from "zod";
import { SourceKindSchema } from "@kylosonic/opencontext-schemas";
import { listJobs, type JobStatusFilter } from "@/server/jobs";
import { withErrorHandling } from "@/server/api-helpers";
import { RATE_LIMITS } from "@/server/security/rate-limit";
import {
  errorWithLimit,
  jsonWithLimit,
  requireAuthWithLimit,
} from "@/server/session-guard";

export const runtime = "nodejs";

const QuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  status: z.enum(["ACTIVE", "COMPLETED", "PARTIAL", "FAILED"]).optional(),
  workspaceId: z.string().trim().max(128).optional(),
  sourceKind: SourceKindSchema.optional(),
});

function nonEmptyParam(url: URL, name: string): string | undefined {
  const value = url.searchParams.get(name)?.trim();
  return value ? value : undefined;
}

/**
 * GET /api/jobs — accessible personal and team jobs, newest first,
 * with optional search, status, workspace, and sourceKind filters.
 */
export async function GET(request: Request): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireAuthWithLimit(request, {
      namespace: "jobs-read",
      budget: RATE_LIMITS.jobsRead,
      subject: "Job list",
      requiredScope: "jobs:read",
    });
    if (authState.kind !== "OK") return authState.response;
    const url = new URL(request.url);
    const parsed = QuerySchema.safeParse({
      q: nonEmptyParam(url, "q"),
      status: nonEmptyParam(url, "status"),
      workspaceId: nonEmptyParam(url, "workspaceId"),
      sourceKind: nonEmptyParam(url, "sourceKind"),
    });
    if (!parsed.success) {
      return errorWithLimit(
        "VALIDATION_ERROR",
        "Invalid job list filter parameter",
        authState.limit,
      );
    }
    const requestedWorkspace = parsed.data.workspaceId;
    if (
      authState.authType === "API_KEY" &&
      requestedWorkspace !== undefined &&
      requestedWorkspace !== (authState.workspaceId ?? "personal")
    ) {
      return errorWithLimit(
        "FORBIDDEN",
        "API key cannot access that workspace",
        authState.limit,
      );
    }
    const jobs = await listJobs(authState.userId, {
      q: parsed.data.q,
      status: parsed.data.status as JobStatusFilter | undefined,
      workspaceId:
        authState.authType === "API_KEY"
          ? (authState.workspaceId ?? "personal")
          : requestedWorkspace,
      sourceKind: parsed.data.sourceKind,
    });
    return jsonWithLimit(jobs, authState.limit);
  });
}
