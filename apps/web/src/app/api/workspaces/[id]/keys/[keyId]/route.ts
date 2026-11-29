import { withErrorHandling } from "@/server/api-helpers";
import { revokeApiKey } from "@/server/security/api-keys";
import { RATE_LIMITS } from "@/server/security/rate-limit";
import {
  errorWithLimit,
  noContentWithLimit,
  requireSessionWithLimit,
} from "@/server/session-guard";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string; keyId: string }> };

/** DELETE /api/workspaces/[id]/keys/[keyId] — revoke a team key. */
export async function DELETE(
  _request: Request,
  context: RouteContext,
): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireSessionWithLimit(
      "workspace-api-key-revoke",
      RATE_LIMITS.workspaceMutation,
      "Team API keys",
    );
    if (authState.kind !== "OK") return authState.response;
    const { id, keyId } = await context.params;
    const result = await revokeApiKey(authState.userId, id, keyId);
    if (result.kind === "NOT_FOUND") {
      return errorWithLimit("NOT_FOUND", "API key not found", authState.limit);
    }
    if (result.kind === "FORBIDDEN") {
      return errorWithLimit(
        "FORBIDDEN",
        "You don't have permission to manage team API keys",
        authState.limit,
      );
    }
    return noContentWithLimit(authState.limit);
  });
}
