import {
  ConnectorConfigInputSchema,
  ConnectorProviderSchema,
} from "@kylosonic/opencontext-schemas";
import { withErrorHandling } from "@/server/api-helpers";
import {
  deleteWorkspaceConnector,
  upsertWorkspaceConnector,
} from "@/server/connectors/config";
import { RATE_LIMITS } from "@/server/security/rate-limit";
import {
  errorWithLimit,
  jsonWithLimit,
  noContentWithLimit,
  parseValidatedJson,
  requireSessionWithLimit,
} from "@/server/session-guard";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string; provider: string }> };

/** PUT /api/workspaces/[id]/connectors/[provider] — create or rotate config. */
export async function PUT(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireSessionWithLimit(
      "workspace-connector-update",
      RATE_LIMITS.workspaceMutation,
      "Team connectors",
    );
    if (authState.kind !== "OK") return authState.response;
    const { id, provider: rawProvider } = await context.params;
    const provider = ConnectorProviderSchema.safeParse(rawProvider.toUpperCase());
    if (!provider.success) {
      return errorWithLimit(
        "VALIDATION_ERROR",
        "Connector provider must be GitHub or Linear",
        authState.limit,
      );
    }
    const parsed = await parseValidatedJson(
      request,
      ConnectorConfigInputSchema,
      authState.limit,
      "Provide a valid GitHub repository or Linear team and API token",
      4_096,
    );
    if (!parsed.ok) return parsed.response;
    if (parsed.data.provider !== provider.data) {
      return errorWithLimit(
        "VALIDATION_ERROR",
        "Connector provider does not match the request path",
        authState.limit,
      );
    }
    const result = await upsertWorkspaceConnector(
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
        "You don't have permission to manage team connectors",
        authState.limit,
      );
    }
    return jsonWithLimit(result.connector, authState.limit);
  });
}

/** DELETE /api/workspaces/[id]/connectors/[provider] — remove a connector. */
export async function DELETE(
  _request: Request,
  context: RouteContext,
): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireSessionWithLimit(
      "workspace-connector-delete",
      RATE_LIMITS.workspaceMutation,
      "Team connectors",
    );
    if (authState.kind !== "OK") return authState.response;
    const { id, provider: rawProvider } = await context.params;
    const provider = ConnectorProviderSchema.safeParse(rawProvider.toUpperCase());
    if (!provider.success) {
      return errorWithLimit(
        "VALIDATION_ERROR",
        "Connector provider must be GitHub or Linear",
        authState.limit,
      );
    }
    const result = await deleteWorkspaceConnector(
      id,
      authState.userId,
      provider.data,
    );
    if (result.kind === "NOT_FOUND") {
      return errorWithLimit("NOT_FOUND", "Connector not found", authState.limit);
    }
    if (result.kind === "FORBIDDEN") {
      return errorWithLimit(
        "FORBIDDEN",
        "You don't have permission to manage team connectors",
        authState.limit,
      );
    }
    return noContentWithLimit(authState.limit);
  });
}
