import { NextResponse } from "next/server";
import { errorResponse, withErrorHandling } from "@/server/api-helpers";
import { prisma } from "@/server/db/prisma";
import { jobToSummary } from "@/server/jobs";
import {
  applyRateLimitHeaders,
  RATE_LIMITS,
} from "@/server/security/rate-limit";
import { completeUpload } from "@/server/uploads";
import {
  assertWorkspaceScope,
  errorWithLimit,
  requireAuthWithLimit,
} from "@/server/session-guard";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/** POST /api/uploads/[id]/complete — verify the object and create the job. */
export async function POST(_request: Request, context: RouteContext): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireAuthWithLimit(_request, {
      namespace: "upload-complete",
      budget: RATE_LIMITS.uploadComplete,
      subject: "Upload completion",
      requiredScope: "uploads:write",
    });
    if (authState.kind !== "OK") return authState.response;

    const { id } = await context.params;
    if (authState.authType === "API_KEY") {
      const intent = await prisma.uploadIntent.findFirst({
        where: { id, userId: authState.userId },
        select: { workspaceId: true },
      });
      if (!intent) {
        return errorWithLimit("NOT_FOUND", "Upload intent not found", authState.limit);
      }
      const scopeDenied = assertWorkspaceScope(
        authState,
        intent.workspaceId,
        "API key cannot complete this upload",
      );
      if (scopeDenied) return scopeDenied;
    }
    const result = await completeUpload(id, authState.userId);
    switch (result.kind) {
      case "NOT_FOUND":
        return errorResponse("NOT_FOUND", "Upload intent not found");
      case "FORBIDDEN":
        return errorResponse("FORBIDDEN", "You don't have access to this upload");
      case "EXPIRED":
        return errorResponse("UPLOAD_EXPIRED", "Upload intent has expired");
      case "IN_PROGRESS":
        return errorResponse(
          "UPLOAD_INCOMPLETE",
          "Upload completion is already in progress",
        );
      case "INCOMPLETE":
        return errorResponse(
          "UPLOAD_INCOMPLETE",
          "The uploaded object is missing or does not match the declared file",
        );
      case "INVALID_CONTENT":
        return errorResponse("VALIDATION_ERROR", result.message);
      case "OK": {
        const response = NextResponse.json(jobToSummary(result.job), { status: 201 });
        return applyRateLimitHeaders(response, authState.limit);
      }
    }
  });
}
