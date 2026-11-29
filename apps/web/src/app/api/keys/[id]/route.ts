import { withErrorHandling } from "@/server/api-helpers";
import { revokeApiKey } from "@/server/security/api-keys";
import { RATE_LIMITS } from "@/server/security/rate-limit";
import {
  errorWithLimit,
  noContentWithLimit,
  requireSessionWithLimit,
} from "@/server/session-guard";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/** DELETE /api/keys/[id] — revoke a personal API key (session only). */
export async function DELETE(
  _request: Request,
  context: RouteContext,
): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireSessionWithLimit(
      "personal-api-key-revoke",
      RATE_LIMITS.workspaceMutation,
      "API keys",
    );
    if (authState.kind !== "OK") return authState.response;
    const { id } = await context.params;
    const result = await revokeApiKey(authState.userId, null, id);
    if (result.kind === "NOT_FOUND") {
      return errorWithLimit("NOT_FOUND", "API key not found", authState.limit);
    }
    if (result.kind === "FORBIDDEN") {
      return errorWithLimit("FORBIDDEN", "API key cannot be revoked", authState.limit);
    }
    return noContentWithLimit(authState.limit);
  });
}
