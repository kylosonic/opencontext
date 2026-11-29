import { NextResponse } from "next/server";
import { CompleteUploadBatchRequestSchema } from "@kylosonic/opencontext-schemas";
import { errorResponse, readJsonBody, withErrorHandling } from "@/server/api-helpers";
import { prisma } from "@/server/db/prisma";
import { jobToSummary } from "@/server/jobs";
import {
  applyRateLimitHeaders,
  RATE_LIMITS,
} from "@/server/security/rate-limit";
import { completeUploadBatch } from "@/server/uploads";
import {
  errorWithLimit,
  requireAuthWithLimit,
} from "@/server/session-guard";

export const runtime = "nodejs";

/** POST /api/uploads/batch/complete — commit an ordered image-set job. */
export async function POST(request: Request): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireAuthWithLimit(request, {
      namespace: "upload-complete",
      budget: RATE_LIMITS.uploadComplete,
      subject: "Upload completion",
      requiredScope: "uploads:write",
    });
    if (authState.kind !== "OK") return authState.response;

    const body = await readJsonBody(request, 64 * 1024);
    if (!body.ok) {
      if (body.reason === "TOO_LARGE") {
        return errorResponse("VALIDATION_ERROR", "Image-set request is too large");
      }
      return errorResponse("VALIDATION_ERROR", "Request body must be valid JSON");
    }
    const parsed = CompleteUploadBatchRequestSchema.safeParse(body.value);
    if (!parsed.success) {
      return errorResponse("VALIDATION_ERROR", "Image-set upload data is invalid");
    }
    if (
      authState.authType === "API_KEY" &&
      parsed.data.workspaceId !== undefined &&
      parsed.data.workspaceId !== authState.workspaceId
    ) {
      return errorWithLimit(
        "FORBIDDEN",
        "API key cannot complete uploads for that team",
        authState.limit,
      );
    }
    if (authState.authType === "API_KEY") {
      const intents = await prisma.uploadIntent.findMany({
        where: { id: { in: parsed.data.uploadIds }, userId: authState.userId },
        select: { workspaceId: true },
      });
      if (intents.length !== parsed.data.uploadIds.length) {
        return errorWithLimit(
          "NOT_FOUND",
          "One or more uploads were not found",
          authState.limit,
        );
      }
      if (
        intents.some(
          (intent) => intent.workspaceId !== authState.workspaceId,
        )
      ) {
        return errorWithLimit(
          "FORBIDDEN",
          "API key cannot complete these uploads",
          authState.limit,
        );
      }
    }

    const result = await completeUploadBatch(
      parsed.data.uploadIds,
      authState.userId,
      parsed.data.detailLevel,
      authState.authType === "API_KEY"
        ? (authState.workspaceId ?? undefined)
        : parsed.data.workspaceId,
    );
    switch (result.kind) {
      case "NOT_FOUND":
        return errorResponse("NOT_FOUND", "One or more uploads were not found");
      case "FORBIDDEN":
        return errorResponse("FORBIDDEN", "You don't have access to these uploads");
      case "EXPIRED":
        return errorResponse("UPLOAD_EXPIRED", "One or more uploads have expired");
      case "IN_PROGRESS":
        return errorResponse(
          "UPLOAD_INCOMPLETE",
          "Upload completion is already in progress",
        );
      case "INCOMPLETE":
        return errorResponse(
          "UPLOAD_INCOMPLETE",
          "One or more uploaded objects are missing or incomplete",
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
