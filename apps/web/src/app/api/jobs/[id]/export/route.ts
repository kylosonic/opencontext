import { withErrorHandling } from "@/server/api-helpers";
import { getJob } from "@/server/jobs";
import { buildResultView } from "@/server/jobs/jobViews";
import { loadJobResultsData } from "@/server/jobs/loadJobResults";
import { applyRateLimitHeaders, RATE_LIMITS } from "@/server/security/rate-limit";
import {
  errorWithLimit,
  requireAuthWithLimit,
} from "@/server/session-guard";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/** Owner-only Markdown or JSON export for a terminal analysis. */
export async function GET(request: Request, context: RouteContext): Promise<Response> {
  return withErrorHandling(async () => {
    const authState = await requireAuthWithLimit(request, {
      namespace: "export",
      budget: RATE_LIMITS.export,
      subject: "Export",
      requiredScope: "exports:read",
    });
    if (authState.kind !== "OK") return authState.response;

    const format = new URL(request.url).searchParams.get("format") ?? "markdown";
    if (format !== "markdown" && format !== "json") {
      return errorWithLimit(
        "VALIDATION_ERROR",
        "Export format must be markdown or json",
        authState.limit,
      );
    }

    const { id } = await context.params;
    const result = await getJob(id, authState.userId);
    if (result.kind === "NOT_FOUND") {
      return errorWithLimit("NOT_FOUND", "Job not found", authState.limit);
    }
    if (result.kind === "FORBIDDEN") {
      return errorWithLimit(
        "FORBIDDEN",
        "You don't have access to this job",
        authState.limit,
      );
    }
    if (
      authState.authType === "API_KEY" &&
      result.job.workspaceId !== authState.workspaceId
    ) {
      return errorWithLimit(
        "FORBIDDEN",
        "API key cannot export this job",
        authState.limit,
      );
    }
    if (result.job.status !== "COMPLETED" && result.job.status !== "PARTIAL") {
      return errorWithLimit(
        "NOT_FOUND",
        "This job has no generated context to export",
        authState.limit,
      );
    }

    const data = await loadJobResultsData(id);
    const view = buildResultView(result.job, data);
    const filename = safeFilename(result.job.displayName);
    if (format === "markdown") {
      if (!view.markdown) {
        return errorWithLimit(
          "NOT_FOUND",
          "This job has no Markdown export",
          authState.limit,
        );
      }
      return applyRateLimitHeaders(new Response(view.markdown, {
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": `attachment; filename="opencontext-${filename}.md"`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      }), authState.limit);
    }

    return applyRateLimitHeaders(new Response(JSON.stringify(view.json, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="opencontext-${filename}.json"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    }), authState.limit);
  });
}

function safeFilename(displayName: string): string {
  const stem = displayName.replace(/\.[^.]+$/, "");
  return stem.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "context";
}
