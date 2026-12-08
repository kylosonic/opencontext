import { SearchEvidenceQuerySchema } from "@kylosonic/opencontext-schemas";
import { withErrorHandling } from "@/server/api-helpers";
import { searchEvidence } from "@/server/jobs/searchEvidence";
import { RATE_LIMITS } from "@/server/security/rate-limit";
import {
  errorWithLimit,
  jsonWithLimit,
  requireAuthWithLimit,
} from "@/server/session-guard";

export const runtime = "nodejs";

function param(url: URL, name: string): string | undefined {
  const value = url.searchParams.get(name)?.trim();
  return value ? value : undefined;
}

/** GET /api/search — search accessible job evidence and display names. */
export async function GET(request: Request): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireAuthWithLimit(request, {
      namespace: "evidence-search",
      budget: RATE_LIMITS.evidenceSearch,
      subject: "Evidence search",
      requiredScope: "jobs:read",
    });
    if (authState.kind !== "OK") return authState.response;
    const url = new URL(request.url);
    const parsed = SearchEvidenceQuerySchema.safeParse({
      q: param(url, "q"),
      workspaceId: param(url, "workspaceId"),
      source: param(url, "source"),
      limit: param(url, "limit"),
      cursor: param(url, "cursor"),
    });
    if (!parsed.success) {
      return errorWithLimit(
        "VALIDATION_ERROR",
        "Search needs a 2–200 character query and valid scope, source, limit, and cursor",
        authState.limit,
      );
    }
    const apiKeyWorkspace =
      authState.authType === "API_KEY"
        ? (authState.workspaceId ?? "personal")
        : undefined;
    if (
      apiKeyWorkspace &&
      parsed.data.workspaceId !== undefined &&
      parsed.data.workspaceId !== apiKeyWorkspace
    ) {
      return errorWithLimit(
        "FORBIDDEN",
        "API key cannot search that workspace",
        authState.limit,
      );
    }
    const result = await searchEvidence(authState.userId, {
      ...parsed.data,
      ...(apiKeyWorkspace ? { workspaceId: apiKeyWorkspace } : {}),
    });
    if (result.kind === "INVALID_CURSOR") {
      return errorWithLimit("VALIDATION_ERROR", "Search cursor is invalid", authState.limit);
    }
    if (result.kind === "NOT_FOUND") {
      return errorWithLimit("NOT_FOUND", "Workspace not found", authState.limit);
    }
    return jsonWithLimit(
      { hits: result.hits, nextCursor: result.nextCursor },
      authState.limit,
    );
  });
}
