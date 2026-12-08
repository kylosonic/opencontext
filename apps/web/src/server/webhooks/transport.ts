import { createHmac } from "node:crypto";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { resolvePublicHost } from "@/server/imports/ssrf";

const MAX_RESPONSE_BYTES = 4 * 1024;
const REQUEST_TIMEOUT_MS = 10_000;

export interface ResolvedWebhookTarget {
  address: string;
  family: 4 | 6;
}

export interface WebhookHttpResponse {
  statusCode: number;
  bodySnippet: string;
}

export interface WebhookTransport {
  resolve(url: URL): Promise<ResolvedWebhookTarget>;
  request(
    url: URL,
    target: ResolvedWebhookTarget,
    headers: Record<string, string>,
    body: string,
  ): Promise<WebhookHttpResponse>;
}

export function validateWebhookUrl(rawUrl: string): URL {
  const url = new URL(rawUrl);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("Webhook URL must use HTTP or HTTPS");
  }
  if (url.username || url.password || url.hash) {
    throw new Error("Webhook URL cannot contain credentials or fragments");
  }
  return url;
}

export function signWebhookBody(
  body: string,
  secret: string,
  timestampSec: number,
): string {
  const digest = createHmac("sha256", secret)
    .update(`${timestampSec}.${body}`, "utf8")
    .digest("hex");
  return `sha256=${digest}`;
}

export function buildWebhookHeaders(input: {
  event: string;
  deliveryId: string;
  secret: string;
  body: string;
  timestampSec: number;
}): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "Content-Length": String(Buffer.byteLength(input.body, "utf8")),
    "User-Agent": "OpenContext-Webhooks/1",
    "X-OpenContext-Event": input.event,
    "X-OpenContext-Delivery": input.deliveryId,
    "X-OpenContext-Timestamp": String(input.timestampSec),
    "X-OpenContext-Signature": signWebhookBody(
      input.body,
      input.secret,
      input.timestampSec,
    ),
  };
}

/** Send directly to the validated IP; redirects are never followed. */
export function sendPinnedWebhookRequest(
  url: URL,
  target: ResolvedWebhookTarget,
  headers: Record<string, string>,
  body: string,
): Promise<WebhookHttpResponse> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let wallTimer: ReturnType<typeof setTimeout> | null = null;
    const finish = (
      callback: () => void,
    ) => {
      if (settled) return;
      settled = true;
      if (wallTimer) clearTimeout(wallTimer);
      callback();
    };
    const requestImpl = url.protocol === "https:" ? httpsRequest : httpRequest;
    const request = requestImpl({
      protocol: url.protocol,
      hostname: target.address,
      family: target.family,
      port: url.port || undefined,
      path: `${url.pathname}${url.search}`,
      method: "POST",
      headers: { ...headers, Host: url.host },
      servername: url.protocol === "https:" ? url.hostname : undefined,
      agent: false,
    });

    request.setTimeout(REQUEST_TIMEOUT_MS, () => {
      request.destroy(new Error("Webhook request timed out"));
    });
    wallTimer = setTimeout(() => {
      request.destroy(new Error("Webhook request exceeded its wall-clock limit"));
    }, REQUEST_TIMEOUT_MS);
    request.once("error", (error) => finish(() => reject(error)));
    request.once("response", (response) => {
      const chunks: Buffer[] = [];
      let received = 0;
      const complete = () => {
        finish(() =>
          resolve({
            statusCode: response.statusCode ?? 0,
            bodySnippet: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      };
      response.on("data", (chunk: Buffer) => {
        if (settled) {
          response.destroy();
          return;
        }
        const remaining = MAX_RESPONSE_BYTES - received;
        const accepted = chunk.subarray(0, remaining);
        chunks.push(accepted);
        received += accepted.byteLength;
        if (received >= MAX_RESPONSE_BYTES) {
          // Stop a slow-read or bandwidth-drain response as soon as the safe
          // snippet is complete rather than waiting for an attacker-sized body.
          response.destroy();
          complete();
        }
      });
      response.once("end", complete);
      response.once("error", (error) => finish(() => reject(error)));
    });
    request.end(body);
  });
}

export const defaultWebhookTransport: WebhookTransport = {
  resolve: (url) => resolvePublicHost(url),
  request: sendPinnedWebhookRequest,
};

export async function resolveWebhookDestination(rawUrl: string): Promise<URL> {
  const url = validateWebhookUrl(rawUrl);
  await resolvePublicHost(url);
  return url;
}
