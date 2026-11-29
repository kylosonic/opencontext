import { NextResponse } from "next/server";
import { errorResponse, verifyOpsToken, withErrorHandling } from "@/server/api-helpers";
import {
  applyRateLimitHeaders,
  consumeRateLimit,
  RATE_LIMITS,
  requestRateKey,
} from "@/server/security/rate-limit";
import { dispatchWebhookDeliveries } from "@/server/webhooks/deliveries";

export const runtime = "nodejs";

/** POST /api/ops/webhooks/dispatch — retry due signed deliveries. */
export async function POST(request: Request): Promise<Response> {
  return withErrorHandling(async () => {
    const limit = await consumeRateLimit(
      requestRateKey(request, "ops-webhooks-dispatch"),
      RATE_LIMITS.operations.limit,
      RATE_LIMITS.operations.windowMs,
    );
    if (!limit.allowed) {
      return applyRateLimitHeaders(
        errorResponse(
          limit.unavailable ? "INTERNAL" : "RATE_LIMITED",
          limit.unavailable
            ? "Webhook dispatch is temporarily unavailable"
            : "Webhook dispatch limit reached — try again shortly",
        ),
        limit,
      );
    }
    if (!verifyOpsToken(request)) {
      return applyRateLimitHeaders(
        errorResponse("WORKER_UNAUTHORIZED", "Invalid operations token"),
        limit,
      );
    }
    const result = await dispatchWebhookDeliveries({ limit: 100 });
    return applyRateLimitHeaders(NextResponse.json(result), limit);
  });
}
