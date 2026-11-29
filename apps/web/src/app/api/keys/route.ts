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

/** GET /api/keys — list active personal developer keys (session only). */
export async function GET(): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireSessionWithLimit(
      "personal-api-keys-read",
      RATE_LIMITS.jobsRead,
      "API keys",
    );
    if (authState.kind !== "OK") return authState.response;
    const result = await listApiKeys(authState.userId, null);
    if (result.kind !== "OK") {
      return errorWithLimit("INTERNAL", "Could not list API keys", authState.limit);
    }
    return jsonWithLimit(result.apiKeys, authState.limit);
  });
}

/** POST /api/keys — issue a personal API key. Plaintext is returned once. */
export async function POST(request: Request): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireSessionWithLimit(
      "personal-api-key-create",
      RATE_LIMITS.workspaceMutation,
      "API keys",
    );
    if (authState.kind !== "OK") return authState.response;
    const parsed = await parseValidatedJson(
      request,
      ApiKeyCreateRequestSchema,
      authState.limit,
      "Provide a name, at least one valid scope, and a future expiry within one year",
    );
    if (!parsed.ok) return parsed.response;

    const result = await createApiKey(authState.userId, null, parsed.data);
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
