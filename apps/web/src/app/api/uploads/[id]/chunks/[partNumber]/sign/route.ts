import { NextResponse } from "next/server";
import { errorResponse, withErrorHandling } from "@/server/api-helpers";
import { prisma } from "@/server/db/prisma";
import { applyRateLimitHeaders, RATE_LIMITS } from "@/server/security/rate-limit";
import { presignUploadChunk } from "@/server/uploads";
import {
  assertWorkspaceScope,
  errorWithLimit,
  requireAuthWithLimit,
} from "@/server/session-guard";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string; partNumber: string }> };

export async function POST(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireAuthWithLimit(request, {
      namespace: "upload-chunk-sign",
      budget: RATE_LIMITS.uploadChunk,
      subject: "Chunk upload",
      requiredScope: "uploads:write",
    });
    if (authState.kind !== "OK") return authState.response;
    const { id, partNumber: rawPart } = await context.params;
    const partNumber = Number.parseInt(rawPart, 10);
    if (!/^\d+$/.test(rawPart) || !Number.isSafeInteger(partNumber) || partNumber < 1) {
      return errorResponse("VALIDATION_ERROR", "Part number must be a positive integer");
    }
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
      "API key cannot sign this upload part",
    );
    if (scopeDenied) return scopeDenied;
    const result = await presignUploadChunk(id, authState.userId, partNumber);
    if (result.kind === "NOT_FOUND") {
      return errorResponse("NOT_FOUND", "Upload intent not found");
    }
    if (result.kind === "FORBIDDEN") {
      return errorResponse("FORBIDDEN", "You don't have access to this upload");
    }
    if (result.kind === "EXPIRED") {
      return errorResponse("UPLOAD_EXPIRED", "Upload intent has expired");
    }
    if (result.kind === "IN_PROGRESS") {
      return errorResponse("UPLOAD_INCOMPLETE", "Upload completion is already in progress");
    }
    if (result.kind === "INVALID_PART") {
      return errorResponse("VALIDATION_ERROR", result.message);
    }
    return applyRateLimitHeaders(
      NextResponse.json({ url: result.url, expiresInSec: result.expiresInSec }),
      authState.limit,
    );
  });
}
