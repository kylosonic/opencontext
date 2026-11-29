import { NextResponse } from "next/server";
import { z } from "zod";
import { UploadIntentRequestSchema } from "@kylosonic/opencontext-schemas";
import { errorResponse, readJsonBody, withErrorHandling } from "@/server/api-helpers";
import {
  applyRateLimitHeaders,
  RATE_LIMITS,
} from "@/server/security/rate-limit";
import { createMultipartUploadIntent } from "@/server/uploads";
import {
  errorWithLimit,
  requireAuthWithLimit,
} from "@/server/session-guard";

export const runtime = "nodejs";

const MultipartIntentSchema = UploadIntentRequestSchema.extend({
  chunkSizeBytes: z.number().int().positive().optional(),
}).strict();

/** POST /api/uploads/multipart — initialize a resumable chunked upload intent. */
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
      return errorResponse("VALIDATION_ERROR", "Request body must be valid JSON");
    }
    const parsed = MultipartIntentSchema.safeParse(body.value);
    if (!parsed.success) {
      return errorResponse("VALIDATION_ERROR", "Multipart upload parameters are invalid");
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

    const result = await createMultipartUploadIntent({
      userId: authState.userId,
      filename: parsed.data.filename,
      sizeBytes: parsed.data.sizeBytes,
      mime: parsed.data.mime,
      detailLevel: parsed.data.detailLevel,
      chunkSizeBytes: parsed.data.chunkSizeBytes,
      ...(authState.authType === "API_KEY"
        ? authState.workspaceId
          ? { workspaceId: authState.workspaceId }
          : {}
        : parsed.data.workspaceId
          ? { workspaceId: parsed.data.workspaceId }
          : {}),
    });
    if (result.kind === "INVALID") {
      return errorResponse(result.code, result.message);
    }

    return applyRateLimitHeaders(
      NextResponse.json(
        {
          uploadId: result.uploadId,
          chunkSizeBytes: result.chunkSizeBytes,
          totalParts: result.totalParts,
          expiresAt: result.expiresAt,
        },
        { status: 201 },
      ),
      authState.limit,
    );
  });
}
