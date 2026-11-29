import { withErrorHandling } from "@/server/api-helpers";
import { usageSummaryForUser } from "@/server/billing/usage";
import { RATE_LIMITS } from "@/server/security/rate-limit";
import {
  errorWithLimit,
  jsonWithLimit,
  requireAuthWithLimit,
} from "@/server/session-guard";

export const runtime = "nodejs";

/** GET /api/usage — personal or team usage & cost summary for signed-in users. */
export async function GET(request: Request): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireAuthWithLimit(request, {
      namespace: "usage-read",
      budget: RATE_LIMITS.usageRead,
      subject: "Usage history",
      requiredScope: "usage:read",
    });
    if (authState.kind !== "OK") return authState.response;

    const url = new URL(request.url);
    const requestedWorkspace =
      url.searchParams.get("workspaceId")?.trim() || undefined;
    if (
      authState.authType === "API_KEY" &&
      requestedWorkspace !== undefined &&
      requestedWorkspace !== authState.workspaceId
    ) {
      return errorWithLimit(
        "FORBIDDEN",
        "API key cannot access that team's usage",
        authState.limit,
      );
    }
    const workspaceId =
      authState.authType === "API_KEY"
        ? (authState.workspaceId ?? undefined)
        : requestedWorkspace;
    const rawDays = url.searchParams.get("days");
    let days: number | undefined;
    if (rawDays !== null && rawDays !== "") {
      const parsed = Number.parseInt(rawDays, 10);
      if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 365) {
        return errorWithLimit(
          "VALIDATION_ERROR",
          "days must be an integer between 1 and 365",
          authState.limit,
        );
      }
      days = parsed;
    }

    const summary = await usageSummaryForUser(authState.userId, {
      workspaceId,
      days,
      personalOnly: authState.authType === "API_KEY" && !workspaceId,
    });
    if (!summary) {
      return errorWithLimit(
        "FORBIDDEN",
        "You don't have access to that team's usage",
        authState.limit,
      );
    }
    return jsonWithLimit(summary, authState.limit);
  });
}
