import { withErrorHandling } from "@/server/api-helpers";
import { RATE_LIMITS } from "@/server/security/rate-limit";
import {
  errorWithLimit,
  jsonWithLimit,
  requireSessionWithLimit,
} from "@/server/session-guard";
import { listWorkspaceWebhookDeliveries } from "@/server/webhooks/deliveries";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string; webhookId: string }> };

/** GET /api/workspaces/[id]/webhooks/[webhookId]/deliveries — last 20 attempts. */
export async function GET(
  _request: Request,
  context: RouteContext,
): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireSessionWithLimit(
      "workspace-webhook-deliveries",
      RATE_LIMITS.jobsRead,
      "Team webhooks",
    );
    if (authState.kind !== "OK") return authState.response;
    const { id, webhookId } = await context.params;
    const result = await listWorkspaceWebhookDeliveries(
      id,
      authState.userId,
      webhookId,
    );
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
    return jsonWithLimit(result.deliveries, authState.limit);
  });
}
