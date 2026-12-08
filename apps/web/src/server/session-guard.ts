import { NextResponse } from "next/server";
import type { z } from "zod";
import type { ApiKeyScope } from "@kylosonic/opencontext-schemas";
import { auth } from "@/auth";
import {
  errorResponse,
  rateLimitDeniedResponse,
  readJsonBody,
} from "@/server/api-helpers";
import {
  applyRateLimitHeaders,
  consumeRateLimit,
  type RateLimitResult,
} from "@/server/security/rate-limit";
import {
  authenticateApiKey,
  hasApiKeyScope,
  isApiKeyBearer,
  apiKeyWorkspaceAllows,
} from "@/server/security/api-keys";

export type GuardedSession =
  | { kind: "DENIED"; response: Response }
  | {
      kind: "OK";
      userId: string;
      limit: RateLimitResult;
      authType: "SESSION" | "API_KEY";
      apiKeyId?: string;
      /** API-key workspace boundary; undefined for browser sessions. */
      workspaceId?: string | null;
      scopes?: ApiKeyScope[];
    };

interface AuthRequirement {
  namespace: string;
  budget: { limit: number; windowMs: number };
  subject: string;
  requiredScope?: ApiKeyScope;
}

async function sessionWithLimit(
  namespace: string,
  budget: AuthRequirement["budget"],
  subject: string,
): Promise<GuardedSession> {
  const session = await auth();
  if (!session?.user?.id) {
    return {
      kind: "DENIED",
      response: errorResponse("UNAUTHORIZED", "Sign in required"),
    };
  }
  const limit = await consumeRateLimit(
    `${namespace}:${session.user.id}`,
    budget.limit,
    budget.windowMs,
  );
  if (!limit.allowed) {
    return {
      kind: "DENIED",
      response: rateLimitDeniedResponse(limit, subject),
    };
  }
  return {
    kind: "OK",
    userId: session.user.id,
    limit,
    authType: "SESSION",
  };
}

/** Authenticate the browser session and enforce a user-scoped rate limit. */
export async function requireSessionWithLimit(
  namespace: string,
  budget: { limit: number; windowMs: number },
  subject: string,
): Promise<GuardedSession> {
  return sessionWithLimit(namespace, budget, subject);
}

/**
 * Authenticate either a browser session or a scoped API key. Cookie-auth
 * callers retain the proxy's CSRF protection; Bearer API keys are not
 * cookie-authenticated and are validated at this layer.
 */
export async function requireAuthWithLimit(
  request: Request,
  requirement: AuthRequirement,
): Promise<GuardedSession> {
  if (!isApiKeyBearer(request)) {
    return sessionWithLimit(
      requirement.namespace,
      requirement.budget,
      requirement.subject,
    );
  }

  const principal = await authenticateApiKey(request);
  if (!principal) {
    return {
      kind: "DENIED",
      response: errorResponse("UNAUTHORIZED", "Valid API key required"),
    };
  }
  if (
    requirement.requiredScope &&
    !hasApiKeyScope(principal, requirement.requiredScope)
  ) {
    return {
      kind: "DENIED",
      response: errorResponse(
        "FORBIDDEN",
        `API key is missing the ${requirement.requiredScope} scope`,
      ),
    };
  }
  const limit = await consumeRateLimit(
    `${requirement.namespace}:api-key:${principal.apiKeyId}`,
    requirement.budget.limit,
    requirement.budget.windowMs,
  );
  if (!limit.allowed) {
    return {
      kind: "DENIED",
      response: rateLimitDeniedResponse(limit, requirement.subject),
    };
  }
  return {
    kind: "OK",
    userId: principal.userId,
    limit,
    authType: "API_KEY",
    apiKeyId: principal.apiKeyId,
    workspaceId: principal.workspaceId,
    scopes: principal.scopes,
  };
}

/** Read and validate a strict JSON body against a Zod schema. */
export async function parseValidatedJson<T>(
  request: Request,
  schema: z.ZodType<T>,
  limit: RateLimitResult,
  invalidMessage: string,
  maxBytes = 8_192,
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  const body = await readJsonBody(request, maxBytes);
  if (!body.ok) {
    return {
      ok: false,
      response: applyRateLimitHeaders(
        errorResponse("VALIDATION_ERROR", "Request body must be valid JSON"),
        limit,
      ),
    };
  }
  const parsed = schema.safeParse(body.value);
  if (!parsed.success) {
    return {
      ok: false,
      response: applyRateLimitHeaders(
        errorResponse("VALIDATION_ERROR", invalidMessage),
        limit,
      ),
    };
  }
  return { ok: true, data: parsed.data };
}

export function jsonWithLimit(
  data: unknown,
  limit: RateLimitResult,
  status = 200,
): Response {
  return applyRateLimitHeaders(NextResponse.json(data, { status }), limit);
}

export function noContentWithLimit(limit: RateLimitResult): Response {
  return applyRateLimitHeaders(new NextResponse(null, { status: 204 }), limit);
}

/** Return a denial when an API key is scoped to a different tenant. */
export function assertWorkspaceScope(
  authState: Extract<GuardedSession, { kind: "OK" }>,
  workspaceId: string | null,
  message: string,
): Response | null {
  if (
    authState.authType !== "API_KEY" ||
    apiKeyWorkspaceAllows(
      { workspaceId: authState.workspaceId ?? null },
      workspaceId,
    )
  ) {
    return null;
  }
  return errorWithLimit("FORBIDDEN", message, authState.limit);
}

/** Job-specific alias kept explicit so every mutation has the same check. */
export function assertJobWorkspaceScope(
  authState: Extract<GuardedSession, { kind: "OK" }>,
  job: { workspaceId?: string | null },
  message = "API key cannot access this job",
): Response | null {
  return assertWorkspaceScope(authState, job.workspaceId ?? null, message);
}

export function errorWithLimit(
  code: Parameters<typeof errorResponse>[0],
  message: string,
  limit: RateLimitResult,
): Response {
  return applyRateLimitHeaders(errorResponse(code, message), limit);
}
