import { retryJob } from "@/server/jobs";
import { withErrorHandling } from "@/server/api-helpers";
import { getJob } from "@/server/jobs";
import { RATE_LIMITS } from "@/server/security/rate-limit";
import {
  assertJobWorkspaceScope,
  errorWithLimit,
  jsonWithLimit,
  requireAuthWithLimit,
} from "@/server/session-guard";

export const runtime = "nodejs";

/**
 * POST /api/jobs/[id]/retry — manual retry (jobs.md B5). Only PARTIAL
 * jobs, or FAILED jobs with failureKind TRANSIENT, may be retried
 * (B6: PERMANENT failures cannot be helped by re-running). Failed and
 * not-yet-run stages reset; SUCCEEDED/SKIPPED stages and their stored
 * results are reused. Everything else → 409 RETRY_NOT_ALLOWED.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireAuthWithLimit(request, {
      namespace: "job-retry",
      budget: RATE_LIMITS.jobRetry,
      subject: "Job retry",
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
        "API key cannot retry this job",
      );
      if (scopeDenied) return scopeDenied;
    }
    const result = await retryJob(id, authState.userId);
    if (result.kind === "RETRY_NOT_ALLOWED") {
      if (result.reason === "NOT_FOUND") {
        return errorWithLimit("NOT_FOUND", "Job not found", authState.limit);
      }
      if (result.reason === "FORBIDDEN") {
        return errorWithLimit(
          "FORBIDDEN",
          "You don't have access to this job",
          authState.limit,
        );
      }
      return errorWithLimit("RETRY_NOT_ALLOWED", result.reason, authState.limit);
    }
    return jsonWithLimit(result.job, authState.limit);
  });
}
