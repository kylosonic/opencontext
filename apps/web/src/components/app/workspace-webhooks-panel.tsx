"use client";

import { useEffect, useState } from "react";
import {
  WEBHOOK_EVENTS,
  type WebhookDeliverySummary,
  type WebhookEndpointSummary,
  type WebhookEvent,
} from "@kylosonic/opencontext-schemas";
import { CopyButton } from "@/components/results/copy-button";
import { formatDate } from "@/components/results/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

const DEFAULT_EVENTS: WebhookEvent[] = [...WEBHOOK_EVENTS];

function deliveryTone(status: string): "success" | "warning" | "danger" {
  if (status === "DELIVERED") return "success";
  if (status === "PENDING") return "warning";
  return "danger";
}

export function WorkspaceWebhooksPanel({ workspaceId }: { workspaceId: string }) {
  const base = `/api/workspaces/${encodeURIComponent(workspaceId)}/webhooks`;
  const [endpoints, setEndpoints] = useState<WebhookEndpointSummary[]>([]);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState<WebhookEvent[]>(DEFAULT_EVENTS);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [createdSecret, setCreatedSecret] = useState<string | null>(null);
  const [openDeliveries, setOpenDeliveries] = useState<string | null>(null);
  const [deliveries, setDeliveries] = useState<WebhookDeliverySummary[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch(base, { headers: { Accept: "application/json" } })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load webhooks");
        return (await response.json()) as WebhookEndpointSummary[];
      })
      .then((rows) => {
        if (!cancelled) setEndpoints(rows);
      })
      .catch(() => {
        if (!cancelled) setError("Could not load webhook endpoints.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [base]);

  function toggleEvent(event: WebhookEvent) {
    setEvents((current) =>
      current.includes(event)
        ? current.filter((item) => item !== event)
        : [...current, event],
    );
  }

  async function createEndpoint(formEvent: React.FormEvent) {
    formEvent.preventDefault();
    if (!name.trim() || !url.trim() || events.length === 0 || creating) return;
    setCreating(true);
    setError(null);
    setMessage(null);
    setCreatedSecret(null);
    try {
      const response = await fetch(base, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ name: name.trim(), url: url.trim(), events }),
      });
      const payload = (await response.json().catch(() => null)) as {
        endpoint?: WebhookEndpointSummary;
        secret?: string;
        error?: { message?: string };
      } | null;
      if (!response.ok || !payload?.endpoint || !payload.secret) {
        throw new Error(payload?.error?.message ?? "Could not create webhook.");
      }
      setEndpoints((current) => [payload.endpoint!, ...current]);
      setCreatedSecret(payload.secret);
      setName("");
      setUrl("");
      setEvents(DEFAULT_EVENTS);
      setMessage("Webhook created — copy the signing secret now; it cannot be shown again.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create webhook.");
    } finally {
      setCreating(false);
    }
  }

  async function updateEndpoint(endpoint: WebhookEndpointSummary, enabled: boolean) {
    if (busyId) return;
    setBusyId(endpoint.id);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch(`${base}/${encodeURIComponent(endpoint.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const payload = (await response.json().catch(() => null)) as
        | (WebhookEndpointSummary & { error?: { message?: string } })
        | null;
      if (!response.ok || !payload?.id) {
        throw new Error(payload?.error?.message ?? "Could not update webhook.");
      }
      setEndpoints((current) =>
        current.map((item) => (item.id === endpoint.id ? payload : item)),
      );
      setMessage(enabled ? "Webhook enabled." : "Webhook disabled.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update webhook.");
    } finally {
      setBusyId(null);
    }
  }

  async function deleteEndpoint(endpoint: WebhookEndpointSummary) {
    if (busyId) return;
    setBusyId(endpoint.id);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch(`${base}/${encodeURIComponent(endpoint.id)}`, {
        method: "DELETE",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(payload?.error?.message ?? "Could not delete webhook.");
      }
      setEndpoints((current) => current.filter((item) => item.id !== endpoint.id));
      if (openDeliveries === endpoint.id) setOpenDeliveries(null);
      setMessage("Webhook deleted.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not delete webhook.");
    } finally {
      setBusyId(null);
    }
  }

  async function showDeliveries(endpointId: string) {
    if (busyId) return;
    setBusyId(endpointId);
    setError(null);
    try {
      const response = await fetch(
        `${base}/${encodeURIComponent(endpointId)}/deliveries`,
        { headers: { Accept: "application/json" } },
      );
      const payload = (await response.json().catch(() => null)) as
        | WebhookDeliverySummary[]
        | { error?: { message?: string } }
        | null;
      if (!response.ok || !Array.isArray(payload)) {
        throw new Error(
          (!Array.isArray(payload) && payload?.error?.message) ||
            "Could not load deliveries.",
        );
      }
      setDeliveries(payload);
      setOpenDeliveries(endpointId);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load deliveries.");
    } finally {
      setBusyId(null);
    }
  }

  async function sendTest(endpoint: WebhookEndpointSummary) {
    if (busyId) return;
    setBusyId(endpoint.id);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch(
        `${base}/${encodeURIComponent(endpoint.id)}/test`,
        { method: "POST", headers: { Accept: "application/json" } },
      );
      const payload = (await response.json().catch(() => null)) as
        | (WebhookDeliverySummary & { error?: { message?: string } })
        | null;
      if (!response.ok || !payload?.id) {
        throw new Error(payload?.error?.message ?? "Could not send test event.");
      }
      setMessage(
        payload.status === "DELIVERED"
          ? "Test event delivered."
          : "Test event queued; it will be retried automatically.",
      );
      if (openDeliveries === endpoint.id) await showDeliveries(endpoint.id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not send test event.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Card aria-busy={loading || creating || busyId !== null}>
      <h2 className="text-base font-semibold text-ink">Outbound job webhooks</h2>
      <p className="mt-1 text-sm text-ink-muted">
        Receive HMAC-SHA256 signed job completion, partial, and failure events.
        Endpoints are revalidated against private-network blocking on every attempt.
      </p>

      <form onSubmit={(event) => void createEndpoint(event)} className="mt-4 space-y-3">
        <div className="flex flex-wrap gap-2">
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={80}
            placeholder="Production automation"
            aria-label="Webhook name"
            disabled={creating}
            className="min-w-48 flex-1 rounded-md border border-line bg-panel px-3 py-2 text-sm text-ink"
          />
          <input
            type="url"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://hooks.example.com/opencontext"
            aria-label="Webhook URL"
            disabled={creating}
            className="min-w-64 flex-[2] rounded-md border border-line bg-panel px-3 py-2 font-mono text-xs text-ink"
          />
        </div>
        <fieldset disabled={creating}>
          <legend className="text-xs font-medium text-ink-muted">Events</legend>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
            {WEBHOOK_EVENTS.map((event) => (
              <label key={event} className="flex items-center gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={events.includes(event)}
                  onChange={() => toggleEvent(event)}
                  className="size-4 rounded border-line"
                />
                <span className="font-mono text-xs">{event}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <Button
          type="submit"
          disabled={creating || !name.trim() || !url.trim() || events.length === 0}
        >
          {creating ? "Creating…" : "Add webhook"}
        </Button>
      </form>

      {createdSecret && (
        <div className="mt-4 rounded-lg border border-accent/30 bg-accent/5 p-3">
          <p className="text-xs font-medium text-ink">Signing secret (shown once)</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input
              type="text"
              readOnly
              value={createdSecret}
              aria-label="Generated webhook signing secret"
              className="min-w-56 flex-1 rounded-md border border-line bg-panel px-3 py-1.5 font-mono text-xs text-ink"
            />
            <CopyButton value={createdSecret} label="Copy signing secret" />
          </div>
        </div>
      )}

      {loading ? (
        <p className="mt-4 text-sm text-ink-muted">Loading webhook endpoints…</p>
      ) : endpoints.length > 0 ? (
        <ul className="mt-4 divide-y divide-line">
          {endpoints.map((endpoint) => (
            <li key={endpoint.id} className="py-4 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-ink">{endpoint.name}</span>
                <Badge tone={endpoint.enabled ? "success" : "neutral"}>
                  {endpoint.enabled ? "Enabled" : "Disabled"}
                </Badge>
                <Badge tone="neutral" mono>{endpoint.secretPrefix}…</Badge>
                <span className="font-mono text-[11px] text-ink-faint">
                  {endpoint.events.join(", ")}
                </span>
              </div>
              <p className="mt-1 break-all font-mono text-xs text-ink-muted">
                {endpoint.url}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={busyId === endpoint.id}
                  onClick={() => void sendTest(endpoint)}
                >
                  Send test
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={busyId === endpoint.id}
                  onClick={() => void showDeliveries(endpoint.id)}
                >
                  Deliveries
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={busyId === endpoint.id}
                  onClick={() => void updateEndpoint(endpoint, !endpoint.enabled)}
                >
                  {endpoint.enabled ? "Disable" : "Enable"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="danger-ghost"
                  disabled={busyId === endpoint.id}
                  onClick={() => void deleteEndpoint(endpoint)}
                >
                  Delete
                </Button>
              </div>
              {openDeliveries === endpoint.id && (
                <div className="mt-3 overflow-x-auto rounded-lg border border-line">
                  {deliveries.length === 0 ? (
                    <p className="p-3 text-xs text-ink-faint">No deliveries yet.</p>
                  ) : (
                    <table className="w-full min-w-[42rem] text-left text-xs">
                      <thead className="bg-panel-muted text-ink-muted">
                        <tr>
                          <th className="px-3 py-2 font-medium">Event</th>
                          <th className="px-3 py-2 font-medium">Status</th>
                          <th className="px-3 py-2 font-medium">Attempts</th>
                          <th className="px-3 py-2 font-medium">HTTP</th>
                          <th className="px-3 py-2 font-medium">Created</th>
                          <th className="px-3 py-2 font-medium">Error</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {deliveries.map((delivery) => (
                          <tr key={delivery.id}>
                            <td className="px-3 py-2 font-mono text-ink">
                              {delivery.eventType}
                            </td>
                            <td className="px-3 py-2">
                              <Badge tone={deliveryTone(delivery.status)}>
                                {delivery.status}
                              </Badge>
                            </td>
                            <td className="px-3 py-2 text-ink-muted">
                              {delivery.attempts}
                            </td>
                            <td className="px-3 py-2 text-ink-muted">
                              {delivery.lastHttpStatus ?? "—"}
                            </td>
                            <td className="px-3 py-2 text-ink-muted">
                              {formatDate(delivery.createdAt)}
                            </td>
                            <td className="max-w-64 truncate px-3 py-2 text-ink-faint">
                              {delivery.lastError ?? "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-xs text-ink-faint">No outbound webhooks configured.</p>
      )}

      {message && <p role="status" className="mt-3 text-sm text-ok">{message}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-err">{error}</p>}
    </Card>
  );
}
