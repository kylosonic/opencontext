import { NextResponse } from "next/server";
import { getWorkerStageData } from "@/server/worker";
import {
  checkClaim,
  enforceRateLimit,
  errorResponse,
  verifyWorkerToken,
  withErrorHandling,
  workerIdOf,
} from "@/server/api-helpers";
import { RATE_LIMITS } from "@/server/security/rate-limit";

export const runtime = "nodejs";

/** GET /api/worker/jobs/[id]/stage-data — durable resume hydration. */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return withErrorHandling(async () => {
    if (!verifyWorkerToken(request)) {
      return errorResponse("WORKER_UNAUTHORIZED", "Invalid or missing worker token");
    }
    const { id } = await context.params;
    const claim = await checkClaim(id, workerIdOf(request));
    if (claim.kind === "NOT_FOUND") {
      return errorResponse("NOT_FOUND", "Job not found");
    }
    if (claim.kind === "NOT_CLAIMED") {
      return errorResponse("VALIDATION_ERROR", "Job is not claimed by this worker");
    }
    const limited = await enforceRateLimit(
      `worker-stage-data:${claim.job.claimedBy}`,
      RATE_LIMITS.workerSource.limit,
      RATE_LIMITS.workerSource.windowMs,
    );
    if (limited) return limited;
    return NextResponse.json(await getWorkerStageData(claim.job));
  });
}
