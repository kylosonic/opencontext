import { z } from "zod";
import { deleteJob, getJob, renameJob } from "@/server/jobs";
import { withErrorHandling } from "@/server/api-helpers";
import { RATE_LIMITS } from "@/server/security/rate-limit";
import {
  assertJobWorkspaceScope,
  errorWithLimit,
  jsonWithLimit,
  noContentWithLimit,
  parseValidatedJson,
  requireAuthWithLimit,
} from "@/server/session-guard";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

const RenameJobSchema = z
  .object({ displayName: z.string().trim().min(1).max(200) })
  .strict();

/**
 * GET /api/jobs/[id] — full job state (owner only; identity.md B4).
 * Non-owner → 403; deleted → 404 (jobs.md B10); anonymous → 401
 * (middleware).
 */
export async function GET(_request: Request, context: RouteContext): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireAuthWithLimit(_request, {
      namespace: "job-read",
      budget: RATE_LIMITS.jobRead,
      subject: "Job read",
      requiredScope: "jobs:read",
    });
    if (authState.kind !== "OK") return authState.response;
    const { id } = await context.params;
    const result = await getJob(id, authState.userId);
    if (result.kind === "NOT_FOUND") {
      return errorWithLimit("NOT_FOUND", "Job not found", authState.limit);
    }
    if (result.kind === "FORBIDDEN") {
      return errorWithLimit(
        "FORBIDDEN",
        "You don't have access to this job",
        authState.limit,
      );
    }
    const scopeDenied = assertJobWorkspaceScope(authState, result.job);
    if (scopeDenied) return scopeDenied;
    return jsonWithLimit(result.job, authState.limit);
  });
}

/** PATCH /api/jobs/[id] — rename a job display name (owner or team OWNER/ADMIN). */
export async function PATCH(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireAuthWithLimit(request, {
      namespace: "job-update",
      budget: RATE_LIMITS.jobUpdate,
      subject: "Job updates",
      requiredScope: "jobs:write",
    });
    if (authState.kind !== "OK") return authState.response;
    const parsed = await parseValidatedJson(
      request,
      RenameJobSchema,
      authState.limit,
      "Job name must be 1–200 characters",
      4_096,
    );
    if (!parsed.ok) return parsed.response;

    const { id } = await context.params;
    const existing = await getJob(id, authState.userId);
    if (existing.kind === "NOT_FOUND") {
      return errorWithLimit("NOT_FOUND", "Job not found", authState.limit);
    }
    if (existing.kind === "FORBIDDEN") {
      return errorWithLimit(
        "FORBIDDEN",
        "You don't have access to this job",
        authState.limit,
      );
    }
    const scopeDenied = assertJobWorkspaceScope(
      authState,
      existing.job,
      "API key cannot update this job",
    );
    if (scopeDenied) return scopeDenied;
    const result = await renameJob(id, authState.userId, parsed.data.displayName);
    if (result.kind === "NOT_FOUND") {
      return errorWithLimit("NOT_FOUND", "Job not found", authState.limit);
    }
    if (result.kind === "FORBIDDEN") {
      return errorWithLimit(
        "FORBIDDEN",
        "You don't have permission to rename this job",
        authState.limit,
      );
    }
    if (result.kind === "INVALID") {
      return errorWithLimit(
        "VALIDATION_ERROR",
        "Job name must be 1–200 characters",
        authState.limit,
      );
    }
    return jsonWithLimit(result.job, authState.limit);
  });
}

/**
 * DELETE /api/jobs/[id] — owner only; removes stored objects then the
 * rows (jobs.md B10). 204 on success.
 */
export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireAuthWithLimit(request, {
      namespace: "job-delete",
      budget: RATE_LIMITS.jobDelete,
      subject: "Job deletion",
      requiredScope: "jobs:write",
    });
    if (authState.kind !== "OK") return authState.response;
    const { id } = await context.params;
    if (authState.authType === "API_KEY") {
      const existing = await getJob(id, authState.userId);
      if (existing.kind !== "OK") {
        return errorWithLimit(
          existing.kind,
          existing.kind === "NOT_FOUND"
            ? "Job not found"
            : "You don't have access to this job",
          authState.limit,
        );
      }
      const scopeDenied = assertJobWorkspaceScope(
        authState,
        existing.job,
        "API key cannot delete this job",
      );
      if (scopeDenied) return scopeDenied;
    }
    const result = await deleteJob(id, authState.userId);
    if (result.kind === "NOT_FOUND") {
      return errorWithLimit("NOT_FOUND", "Job not found", authState.limit);
    }
    if (result.kind === "FORBIDDEN") {
      return errorWithLimit(
        "FORBIDDEN",
        "You don't have access to this job",
        authState.limit,
      );
    }
    return noContentWithLimit(authState.limit);
  });
}
