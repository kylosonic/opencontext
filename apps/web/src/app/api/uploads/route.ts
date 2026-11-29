import { NextResponse } from "next/server";
import { UploadIntentRequestSchema } from "@kylosonic/opencontext-schemas";
import { errorResponse, readJsonBody, withErrorHandling } from "@/server/api-helpers";
import {
  applyRateLimitHeaders,
  RATE_LIMITS,
} from "@/server/security/rate-limit";
import {
  errorWithLimit,
  requireAuthWithLimit,
} from "@/server/session-guard";
import { createUploadIntent } from "@/server/uploads";

export const runtime = "nodejs";

/** POST /api/uploads — create a 15-minute direct-upload intent. */
export async function POST(request: Request): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireAuthWithLimit(request, {
      namespace: "upload-intent",
      budget: RATE_LIMITS.uploadIntent,
      subject: "Upload",
      requiredScope: "uploads:write",
    });
    if (authState.kind !== "OK") return authState.response;

    const body = await readJsonBody(request, 10_000);
    if (!body.ok) {
      if (body.reason === "TOO_LARGE") {
        return errorResponse("VALIDATION_ERROR", "Upload request is too large");
      }
      return errorResponse("VALIDATION_ERROR", "Request body must be valid JSON");
    }
    const parsed = UploadIntentRequestSchema.safeParse(body.value);
    if (!parsed.success) {
      return errorResponse("VALIDATION_ERROR", "Upload intent data is invalid");
    }
    if (
      authState.authType === "API_KEY" &&
      parsed.data.workspaceId !== undefined &&
      parsed.data.workspaceId !== authState.workspaceId
    ) {
      return errorWithLimit(
        "FORBIDDEN",
        "API key cannot upload to that team",
        authState.limit,
      );
    }
    const workspaceId =
      authState.authType === "API_KEY"
        ? (authState.workspaceId ?? undefined)
        : parsed.data.workspaceId;
    const result = await createUploadIntent({
      userId: authState.userId,
      filename: parsed.data.filename,
      sizeBytes: parsed.data.sizeBytes,
      mime: parsed.data.mime,
      detailLevel: parsed.data.detailLevel,
      ...(workspaceId ? { workspaceId } : {}),
    });
    if (result.kind === "INVALID") {
      return errorResponse(result.code, result.message);
    }
    const response = NextResponse.json(
      {
        uploadId: result.uploadId,
        method: result.method,
        url: result.url,
        headers: result.headers,
        expiresAt: result.expiresAt,
      },
      { status: 201 },
    );
    return applyRateLimitHeaders(response, authState.limit);
  });
}
