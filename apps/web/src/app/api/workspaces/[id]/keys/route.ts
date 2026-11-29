import { ApiKeyCreateRequestSchema } from "@kylosonic/opencontext-schemas";
import { withErrorHandling } from "@/server/api-helpers";
import { createApiKey, listApiKeys } from "@/server/security/api-keys";
import { RATE_LIMITS } from "@/server/security/rate-limit";
import {
  errorWithLimit,
  jsonWithLimit,
  parseValidatedJson,
  requireSessionWithLimit,
} from "@/server/session-guard";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/** GET /api/workspaces/[id]/keys — list team keys for apikeys:manage roles. */
export async function GET(
  _request: Request,
  context: RouteContext,
): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireSessionWithLimit(
      "workspace-api-keys-read",
      RATE_LIMITS.jobsRead,
      "Team API keys",
    );
    if (authState.kind !== "OK") return authState.response;
    const { id } = await context.params;
    const result = await listApiKeys(authState.userId, id);
    if (result.kind === "NOT_FOUND") {
      return errorWithLimit("NOT_FOUND", "Team not found", authState.limit);
    }
    if (result.kind === "FORBIDDEN") {
      return errorWithLimit(
        "FORBIDDEN",
        "You don't have permission to manage team API keys",
        authState.limit,
      );
    }
    return jsonWithLimit(result.apiKeys, authState.limit);
  });
}

/** POST /api/workspaces/[id]/keys — issue a workspace-scoped key. */
export async function POST(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireSessionWithLimit(
      "workspace-api-key-create",
      RATE_LIMITS.workspaceMutation,
      "Team API keys",
    );
    if (authState.kind !== "OK") return authState.response;
    const parsed = await parseValidatedJson(
      request,
      ApiKeyCreateRequestSchema,
      authState.limit,
      "Provide a name, at least one valid scope, and a future expiry within one year",
    );
    if (!parsed.ok) return parsed.response;

    const { id } = await context.params;
    const result = await createApiKey(authState.userId, id, parsed.data);
    if (result.kind === "NOT_FOUND") {
      return errorWithLimit("NOT_FOUND", "Team not found", authState.limit);
    }
    if (result.kind === "FORBIDDEN") {
      return errorWithLimit(
        "FORBIDDEN",
        "You don't have permission to manage team API keys",
        authState.limit,
      );
    }
    if (result.kind === "LIMIT_REACHED") {
      return errorWithLimit(
        "VALIDATION_ERROR",
        "Maximum number of active API keys reached",
        authState.limit,
      );
    }
    if (result.kind === "INVALID") {
      return errorWithLimit(
        "VALIDATION_ERROR",
        "Provide a name, at least one valid scope, and a future expiry within one year",
        authState.limit,
      );
    }
    if (result.kind !== "OK") {
      return errorWithLimit("FORBIDDEN", "API key cannot be created", authState.limit);
    }
    return jsonWithLimit({ apiKey: result.apiKey, token: result.token }, authState.limit, 201);
  });
}
