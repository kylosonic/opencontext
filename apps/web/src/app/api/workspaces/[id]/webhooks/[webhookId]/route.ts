import { WebhookEndpointUpdateRequestSchema } from "@kylosonic/opencontext-schemas";
import { withErrorHandling } from "@/server/api-helpers";
import { RATE_LIMITS } from "@/server/security/rate-limit";
import {
  errorWithLimit,
  jsonWithLimit,
  noContentWithLimit,
  parseValidatedJson,
  requireSessionWithLimit,
} from "@/server/session-guard";
import {
  deleteWorkspaceWebhookEndpoint,
  updateWorkspaceWebhookEndpoint,
} from "@/server/webhooks/endpoints";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string; webhookId: string }> };

/** PATCH /api/workspaces/[id]/webhooks/[webhookId] — update an endpoint. */
export async function PATCH(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireSessionWithLimit(
      "workspace-webhook-update",
      RATE_LIMITS.workspaceMutation,
      "Team webhooks",
    );
    if (authState.kind !== "OK") return authState.response;
    const parsed = await parseValidatedJson(
      request,
      WebhookEndpointUpdateRequestSchema,
      authState.limit,
      "Provide at least one valid webhook field",
    );
    if (!parsed.ok) return parsed.response;
    const { id, webhookId } = await context.params;
    const result = await updateWorkspaceWebhookEndpoint(
      id,
      authState.userId,
      webhookId,
      parsed.data,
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
    if (result.kind === "INVALID") {
      return errorWithLimit("VALIDATION_ERROR", result.message, authState.limit);
    }
    return jsonWithLimit(result.endpoint, authState.limit);
  });
}

/** DELETE /api/workspaces/[id]/webhooks/[webhookId] — remove endpoint history. */
export async function DELETE(
  _request: Request,
  context: RouteContext,
): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireSessionWithLimit(
      "workspace-webhook-delete",
      RATE_LIMITS.workspaceMutation,
      "Team webhooks",
    );
    if (authState.kind !== "OK") return authState.response;
    const { id, webhookId } = await context.params;
    const result = await deleteWorkspaceWebhookEndpoint(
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
    return noContentWithLimit(authState.limit);
  });
}
