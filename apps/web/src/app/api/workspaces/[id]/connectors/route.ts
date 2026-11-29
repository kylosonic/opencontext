import { withErrorHandling } from "@/server/api-helpers";
import { listWorkspaceConnectors } from "@/server/connectors/config";
import { RATE_LIMITS } from "@/server/security/rate-limit";
import {
  errorWithLimit,
  jsonWithLimit,
  requireSessionWithLimit,
} from "@/server/session-guard";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/** GET /api/workspaces/[id]/connectors — metadata only, never credentials. */
export async function GET(
  _request: Request,
  context: RouteContext,
): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireSessionWithLimit(
      "workspace-connectors-read",
      RATE_LIMITS.jobsRead,
      "Team connectors",
    );
    if (authState.kind !== "OK") return authState.response;
    const { id } = await context.params;
    const result = await listWorkspaceConnectors(id, authState.userId);
    if (result.kind === "NOT_FOUND") {
      return errorWithLimit("NOT_FOUND", "Team not found", authState.limit);
    }
    if (result.kind === "FORBIDDEN") {
      return errorWithLimit(
        "FORBIDDEN",
        "You don't have permission to manage team connectors",
        authState.limit,
      );
    }
    return jsonWithLimit(result.connectors, authState.limit);
  });
}
