import { NextResponse } from "next/server";
import { errorResponse, withErrorHandling } from "@/server/api-helpers";
import { storage } from "@/server/storage";
import { getUploadIntent, storeLocalUpload } from "@/server/uploads";
import {
  applyRateLimitHeaders,
  RATE_LIMITS,
} from "@/server/security/rate-limit";
import {
  errorWithLimit,
  requireAuthWithLimit,
} from "@/server/session-guard";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * PUT /api/uploads/[id]/body — local-development upload sink. S3 uploads
 * go directly to the presigned object-storage URL instead.
 */
export async function PUT(request: Request, context: RouteContext): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireAuthWithLimit(request, {
      namespace: "upload-body",
      budget: RATE_LIMITS.uploadBody,
      subject: "Upload body",
      requiredScope: "uploads:write",
    });
    if (authState.kind !== "OK") return authState.response;
    if (storage.provider !== "local") {
      return errorResponse(
        "VALIDATION_ERROR",
        "This upload must use its presigned object-storage URL",
      );
    }

    const { id } = await context.params;
    const lookup = await getUploadIntent(id, authState.userId);
    if (lookup.kind === "NOT_FOUND") {
      return errorResponse("NOT_FOUND", "Upload intent not found");
    }
    if (lookup.kind === "FORBIDDEN") {
      return errorResponse("FORBIDDEN", "You don't have access to this upload");
    }
    if (lookup.kind === "EXPIRED") {
      return errorResponse("UPLOAD_EXPIRED", "Upload intent has expired");
    }
    if (lookup.kind === "IN_PROGRESS") {
      return errorResponse(
        "UPLOAD_INCOMPLETE",
        "This upload is already being completed",
      );
    }
    if (
      authState.authType === "API_KEY" &&
      lookup.intent.workspaceId !== authState.workspaceId
    ) {
      return errorWithLimit(
        "FORBIDDEN",
        "API key cannot upload to this destination",
        authState.limit,
      );
    }
    if (!request.body) {
      return errorResponse("VALIDATION_ERROR", "Upload body is empty");
    }

    const contentLength = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(contentLength) && contentLength > lookup.intent.sizeBytes) {
      return errorResponse("FILE_TOO_LARGE", "Upload is larger than declared");
    }
    const result = await storeLocalUpload(
      lookup.intent,
      request.body,
      request.headers.get("content-type"),
    );
    if (result !== "OK") {
      return errorResponse(
        "UPLOAD_INCOMPLETE",
        "Upload size or media type did not match the declared file",
      );
    }
    return applyRateLimitHeaders(
      new NextResponse(null, { status: 204 }),
      authState.limit,
    );
  });
}
