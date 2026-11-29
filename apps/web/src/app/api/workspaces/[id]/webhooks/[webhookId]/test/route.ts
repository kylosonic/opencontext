import { withErrorHandling } from "@/server/api-helpers";
import { RATE_LIMITS } from "@/server/security/rate-limit";
import {
  errorWithLimit,
  jsonWithLimit,
  requireSessionWithLimit,
} from "@/server/session-guard";
import { sendWorkspaceWebhookTest } from "@/server/webhooks/deliveries";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string; webhookId: string }> };

/** POST /api/workspaces/[id]/webhooks/[webhookId]/test — signed test ping. */
export async function POST(
  _request: Request,
  context: RouteContext,
): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireSessionWithLimit(
      "workspace-webhook-test",
      RATE_LIMITS.workspaceMutation,
      "Team webhooks",
    );
    if (authState.kind !== "OK") return authState.response;
    const { id, webhookId } = await context.params;
    const result = await sendWorkspaceWebhookTest(id, authState.userId, webhookId);
    if (result.kind === "NOT_FOUND") {
      return errorWithLimit("NOT_FOUND", "Webhook endpoint not found", authState.limit);
    }
    if (result.kind === "FORBIDDEN") {
      return errorWithLimit(
        "FORBIDDEN",
        "You don't have permission to manage team webhooks",
        authState.limit,
      );
    }
    return jsonWithLimit(result.delivery, authState.limit);
  });
}
