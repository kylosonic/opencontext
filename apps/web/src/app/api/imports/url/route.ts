import { NextResponse } from "next/server";
import { z } from "zod";
import { DetailLevelSchema } from "@kylosonic/opencontext-schemas";
import { errorResponse, readJsonBody, withErrorHandling } from "@/server/api-helpers";
import { importRemoteUrl, RemoteImportError } from "@/server/imports/remote";
import {
  applyRateLimitHeaders,
  RATE_LIMITS,
} from "@/server/security/rate-limit";
import {
  errorWithLimit,
  requireAuthWithLimit,
} from "@/server/session-guard";

export const runtime = "nodejs";
export const maxDuration = 300;

const UrlImportSchema = z
  .object({
    url: z.string().trim().url().max(8_192),
    detailLevel: DetailLevelSchema.default("MEDIUM"),
    workspaceId: z.string().min(1).max(128).optional(),
  })
  .strict();

export async function POST(request: Request): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireAuthWithLimit(request, {
      namespace: "url-import",
      budget: RATE_LIMITS.urlImport,
      subject: "URL import",
      requiredScope: "uploads:write",
    });
    if (authState.kind !== "OK") return authState.response;
    const body = await readJsonBody(request, 16_384);
    if (!body.ok) return errorResponse("VALIDATION_ERROR", "Request body must be valid JSON");
    const parsed = UrlImportSchema.safeParse(body.value);
    if (!parsed.success) {
      return errorResponse("VALIDATION_ERROR", "Enter a public HTTP or HTTPS media URL");
    }
    if (
      authState.authType === "API_KEY" &&
      parsed.data.workspaceId !== undefined &&
      parsed.data.workspaceId !== authState.workspaceId
    ) {
      return errorWithLimit(
        "FORBIDDEN",
        "API key cannot import into that team",
        authState.limit,
      );
    }
    try {
      const result = await importRemoteUrl({
        userId: authState.userId,
        url: parsed.data.url,
        detailLevel: parsed.data.detailLevel,
        ...(authState.authType === "API_KEY"
          ? authState.workspaceId
            ? { workspaceId: authState.workspaceId }
            : {}
          : parsed.data.workspaceId
            ? { workspaceId: parsed.data.workspaceId }
            : {}),
      });
      return applyRateLimitHeaders(
        NextResponse.json({ id: result.jobId }, { status: 201 }),
        authState.limit,
      );
    } catch (error) {
      if (!(error instanceof RemoteImportError)) throw error;
      const response = errorResponse(
        error.code === "TOO_LARGE" ||
          error.code === "UNSUPPORTED" ||
          error.code === "INVALID_URL" ||
          error.code === "VALIDATION_ERROR"
          ? "VALIDATION_ERROR"
          : error.code === "UNSAFE_URL" || error.code === "FORBIDDEN"
            ? "FORBIDDEN"
            : "INTERNAL",
        error.message,
      );
      return applyRateLimitHeaders(response, authState.limit);
    }
  });
}
