import { z } from "zod";
import { DetailLevelSchema } from "@kylosonic/opencontext-schemas";
import { withErrorHandling } from "@/server/api-helpers";
import { rerunJob } from "@/server/jobs";
import { RATE_LIMITS } from "@/server/security/rate-limit";
import { getJob } from "@/server/jobs";
import {
  assertJobWorkspaceScope,
  errorWithLimit,
  jsonWithLimit,
  parseValidatedJson,
  requireAuthWithLimit,
} from "@/server/session-guard";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

const RerunJobSchema = z
  .object({ detailLevel: DetailLevelSchema })
  .strict();

/**
 * POST /api/jobs/[id]/rerun — clone a terminal job's source media into a
 * fresh QUEUED job at the requested detail level.
 */
export async function POST(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireAuthWithLimit(request, {
      namespace: "job-rerun",
      budget: RATE_LIMITS.jobRerun,
      subject: "Job re-runs",
      requiredScope: "jobs:write",
    });
    if (authState.kind !== "OK") return authState.response;
    const parsed = await parseValidatedJson(
      request,
      RerunJobSchema,
      authState.limit,
      "Select a valid detail level (LOW, MEDIUM, or HIGH)",
      4_096,
    );
    if (!parsed.ok) return parsed.response;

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
        "API key cannot re-run this job",
      );
      if (scopeDenied) return scopeDenied;
    }
    const result = await rerunJob(id, authState.userId, parsed.data.detailLevel);
    if (result.kind === "NOT_FOUND") {
      return errorWithLimit("NOT_FOUND", "Job not found", authState.limit);
    }
    if (result.kind === "FORBIDDEN") {
      return errorWithLimit(
        "FORBIDDEN",
        "You don't have permission to re-run this job",
        authState.limit,
      );
    }
    if (result.kind === "NOT_READY") {
      return errorWithLimit(
        "RETRY_NOT_ALLOWED",
        "Wait until the current job finishes before re-running at a new detail level",
        authState.limit,
      );
    }
    if (result.kind === "NO_SOURCE") {
      return errorWithLimit(
        "VALIDATION_ERROR",
        "Source media is no longer available to re-run this job",
        authState.limit,
      );
    }
    return jsonWithLimit(result.job, authState.limit, 201);
  });
}
