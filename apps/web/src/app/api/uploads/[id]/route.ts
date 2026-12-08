import { NextResponse } from "next/server";
import { errorResponse, withErrorHandling } from "@/server/api-helpers";
import { prisma } from "@/server/db/prisma";
import {
  applyRateLimitHeaders,
  RATE_LIMITS,
} from "@/server/security/rate-limit";
import { cancelUpload } from "@/server/uploads";
import {
  assertWorkspaceScope,
  errorWithLimit,
  requireAuthWithLimit,
} from "@/server/session-guard";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/** DELETE /api/uploads/[id] - abort an upload and remove its temporary object. */
export async function DELETE(_request: Request, context: RouteContext): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireAuthWithLimit(_request, {
      namespace: "upload-cancel",
      budget: RATE_LIMITS.uploadCancel,
      subject: "Upload cancellation",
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
        "API key cannot cancel this upload",
      );
      if (scopeDenied) return scopeDenied;
    }
    const result = await cancelUpload(id, authState.userId);
    switch (result.kind) {
      case "NOT_FOUND":
        return errorResponse("NOT_FOUND", "Upload intent not found");
      case "FORBIDDEN":
        return errorResponse("FORBIDDEN", "You don't have access to this upload");
      case "IN_PROGRESS":
        return errorResponse(
          "UPLOAD_INCOMPLETE",
          "This upload cannot be cancelled while completion is in progress",
        );
      case "OK": {
        const response = new NextResponse(null, { status: 204 });
        return applyRateLimitHeaders(response, authState.limit);
      }
    }
  });
}
