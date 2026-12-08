import { NextResponse } from "next/server";
import { errorResponse, withErrorHandling } from "@/server/api-helpers";
import { prisma } from "@/server/db/prisma";
import {
  applyRateLimitHeaders,
  RATE_LIMITS,
} from "@/server/security/rate-limit";
import { getUploadStatus } from "@/server/uploads";
import {
  assertWorkspaceScope,
  errorWithLimit,
  requireAuthWithLimit,
} from "@/server/session-guard";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/** GET /api/uploads/[id]/status — inspect uploaded chunks for resumable uploads. */
export async function GET(
  _request: Request,
  context: RouteContext,
): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireAuthWithLimit(_request, {
      namespace: "upload-status",
      budget: RATE_LIMITS.jobsRead,
      subject: "Upload status",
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
        "API key cannot inspect this upload",
      );
      if (scopeDenied) return scopeDenied;
    }
    const result = await getUploadStatus(id, authState.userId);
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
      case "NOT_MULTIPART":
        return errorResponse(
          "VALIDATION_ERROR",
          "Upload intent is not a resumable chunked upload",
        );
      case "OK":
        return applyRateLimitHeaders(NextResponse.json(result.status), authState.limit);
    }
  });
}
