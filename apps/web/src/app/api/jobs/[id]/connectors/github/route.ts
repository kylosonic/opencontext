import { GitHubConnectorActionSchema } from "@kylosonic/opencontext-schemas";
import { withErrorHandling } from "@/server/api-helpers";
import { exportJobToGithub } from "@/server/connectors/export";
import { RATE_LIMITS } from "@/server/security/rate-limit";
import {
  errorWithLimit,
  jsonWithLimit,
  parseValidatedJson,
  requireSessionWithLimit,
} from "@/server/session-guard";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/** POST /api/jobs/[id]/connectors/github — prefill, create issue, or comment on a PR. */
export async function POST(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireSessionWithLimit(
      "job-github-export",
      RATE_LIMITS.connectorExport,
      "GitHub export",
    );
    if (authState.kind !== "OK") return authState.response;
    const parsed = await parseValidatedJson(
      request,
      GitHubConnectorActionSchema,
      authState.limit,
      "Choose a GitHub action and provide a valid pull request number",
      2_048,
    );
    if (!parsed.ok) return parsed.response;
    const { id } = await context.params;
    const result = await exportJobToGithub(id, authState.userId, parsed.data);
    return connectorResponse(result, authState.limit);
  });
}

function connectorResponse(
  result: Awaited<ReturnType<typeof exportJobToGithub>>,
  limit: Parameters<typeof errorWithLimit>[2],
): Response {
  if (result.kind === "NOT_FOUND") {
    return errorWithLimit("NOT_FOUND", "Job not found", limit);
  }
  if (result.kind === "FORBIDDEN") {
    return errorWithLimit("FORBIDDEN", "You don't have access to this job", limit);
  }
  if (result.kind === "NOT_READY") {
    return errorWithLimit("VALIDATION_ERROR", "Wait for the job to finish before exporting", limit);
  }
  if (result.kind === "NOT_CONFIGURED") {
    return errorWithLimit(
      "NOT_FOUND",
      "GitHub is not configured for this job's team",
      limit,
    );
  }
  if (result.kind === "PROVIDER_ERROR") {
    return errorWithLimit("VALIDATION_ERROR", result.message, limit);
  }
  return jsonWithLimit(result.result, limit);
}
