import { withErrorHandling } from "@/server/api-helpers";
import { exportJobToLinear } from "@/server/connectors/export";
import { RATE_LIMITS } from "@/server/security/rate-limit";
import {
  errorWithLimit,
  jsonWithLimit,
  requireSessionWithLimit,
} from "@/server/session-guard";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/** POST /api/jobs/[id]/connectors/linear — create a Linear issue. */
export async function POST(
  _request: Request,
  context: RouteContext,
): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireSessionWithLimit(
      "job-linear-export",
      RATE_LIMITS.connectorExport,
      "Linear export",
    );
    if (authState.kind !== "OK") return authState.response;
    const { id } = await context.params;
    const result = await exportJobToLinear(id, authState.userId);
    if (result.kind === "NOT_FOUND") {
      return errorWithLimit("NOT_FOUND", "Job not found", authState.limit);
    }
    if (result.kind === "FORBIDDEN") {
      return errorWithLimit("FORBIDDEN", "You don't have access to this job", authState.limit);
    }
    if (result.kind === "NOT_READY") {
      return errorWithLimit(
        "VALIDATION_ERROR",
        "Wait for the job to finish before exporting",
        authState.limit,
      );
    }
    if (result.kind === "NOT_CONFIGURED") {
      return errorWithLimit(
        "NOT_FOUND",
        "Linear is not configured for this job's team",
        authState.limit,
      );
    }
    if (result.kind === "PROVIDER_ERROR") {
      return errorWithLimit("VALIDATION_ERROR", result.message, authState.limit);
    }
    return jsonWithLimit(result.result, authState.limit);
  });
}
