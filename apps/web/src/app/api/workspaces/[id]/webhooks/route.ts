import { withErrorHandling } from "@/server/api-helpers";
import { RATE_LIMITS } from "@/server/security/rate-limit";
import {
  errorWithLimit,
  jsonWithLimit,
  parseValidatedJson,
  requireSessionWithLimit,
} from "@/server/session-guard";
import {
  createWorkspaceWebhookEndpoint,
  listWorkspaceWebhookEndpoints,
} from "@/server/webhooks/endpoints";
import { WebhookEndpointCreateRequestSchema } from "@kylosonic/opencontext-schemas";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/** GET /api/workspaces/[id]/webhooks — list signed endpoint configurations. */
export async function GET(
  _request: Request,
  context: RouteContext,
): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireSessionWithLimit(
      "workspace-webhooks-read",
      RATE_LIMITS.jobsRead,
      "Team webhooks",
    );
    if (authState.kind !== "OK") return authState.response;
    const { id } = await context.params;
    const result = await listWorkspaceWebhookEndpoints(id, authState.userId);
    if (result.kind === "NOT_FOUND") {
      return errorWithLimit("NOT_FOUND", "Team not found", authState.limit);
    }
    if (result.kind === "FORBIDDEN") {
      return errorWithLimit(
        "FORBIDDEN",
        "You don't have permission to manage team webhooks",
        authState.limit,
      );
    }
    return jsonWithLimit(result.endpoints, authState.limit);
  });
}

/** POST /api/workspaces/[id]/webhooks — register an HTTPS webhook endpoint. */
export async function POST(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireSessionWithLimit(
      "workspace-webhook-create",
      RATE_LIMITS.workspaceMutation,
      "Team webhooks",
    );
    if (authState.kind !== "OK") return authState.response;
    const parsed = await parseValidatedJson(
      request,
      WebhookEndpointCreateRequestSchema,
      authState.limit,
      "Provide a name, HTTPS URL, and at least one event",
    );
    if (!parsed.ok) return parsed.response;
    const { id } = await context.params;
    const result = await createWorkspaceWebhookEndpoint(
      id,
      authState.userId,
      parsed.data,
    );
    if (result.kind === "NOT_FOUND") {
      return errorWithLimit("NOT_FOUND", "Team not found", authState.limit);
    }
    if (result.kind === "FORBIDDEN") {
      return errorWithLimit(
        "FORBIDDEN",
        "You don't have permission to manage team webhooks",
        authState.limit,
      );
    }
    if (result.kind === "LIMIT_REACHED") {
      return errorWithLimit(
        "VALIDATION_ERROR",
        "Maximum number of active webhook endpoints reached",
        authState.limit,
      );
    }
    if (result.kind === "INVALID") {
      return errorWithLimit("VALIDATION_ERROR", result.message, authState.limit);
    }
    return jsonWithLimit(
      { endpoint: result.endpoint, secret: result.secret },
      authState.limit,
      201,
    );
  });
}
