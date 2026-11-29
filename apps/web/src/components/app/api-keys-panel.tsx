"use client";

import { useEffect, useState } from "react";
import {
  API_KEY_SCOPES,
  type ApiKeyScope,
  type ApiKeySummary,
} from "@kylosonic/opencontext-schemas";
import { CopyButton } from "@/components/results/copy-button";
import { formatDate } from "@/components/results/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

const DEFAULT_SCOPES: ApiKeyScope[] = [
  "jobs:read",
  "jobs:write",
  "uploads:write",
  "exports:read",
];

export function ApiKeysPanel({ workspaceId }: { workspaceId?: string }) {
  const endpoint = workspaceId
    ? `/api/workspaces/${encodeURIComponent(workspaceId)}/keys`
    : "/api/keys";
  const [keys, setKeys] = useState<ApiKeySummary[]>([]);
  const [name, setName] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [scopes, setScopes] = useState<ApiKeyScope[]>(DEFAULT_SCOPES);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [created, setCreated] = useState<{ name: string; token: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch(endpoint, { headers: { Accept: "application/json" } })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load API keys");
        return (await response.json()) as ApiKeySummary[];
      })
      .then((rows) => {
        if (!cancelled) setKeys(rows);
      })
      .catch(() => {
        if (!cancelled) setError("Could not load API keys.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [endpoint]);

  function toggleScope(scope: ApiKeyScope) {
    setScopes((current) =>
      current.includes(scope)
        ? current.filter((item) => item !== scope)
        : [...current, scope],
    );
  }

  async function createKey(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim() || scopes.length === 0 || creating) return;
    setCreating(true);
    setError(null);
    setMessage(null);
    setCreated(null);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          scopes,
          ...(expiryDate
            ? { expiresAt: new Date(`${expiryDate}T23:59:59.000Z`).toISOString() }
            : {}),
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        apiKey?: ApiKeySummary;
        token?: string;
        error?: { message?: string };
      } | null;
      if (!response.ok || !payload?.apiKey || !payload.token) {
        throw new Error(payload?.error?.message ?? "Could not create API key.");
      }
      setKeys((current) => [payload.apiKey!, ...current]);
      setCreated({ name: payload.apiKey.name, token: payload.token });
      setName("");
      setExpiryDate("");
      setMessage("API key created — copy it now; it cannot be shown again.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create API key.");
    } finally {
      setCreating(false);
    }
  }

  async function revokeKey(id: string) {
    if (revokingId) return;
    setRevokingId(id);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch(`${endpoint}/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(payload?.error?.message ?? "Could not revoke API key.");
      }
      setKeys((current) => current.filter((key) => key.id !== id));
      setMessage("API key revoked.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not revoke API key.");
    } finally {
      setRevokingId(null);
    }
  }

  return (
    <Card aria-busy={loading || creating || revokingId !== null}>
      <h2 className="text-base font-semibold text-ink">
        {workspaceId ? "Team API keys" : "Personal API keys"}
      </h2>
      <p className="mt-1 text-sm text-ink-muted">
        Connect CI pipelines and SDK clients without a browser session. Keys are
        scoped to this {workspaceId ? "team" : "personal account"}, stored as
        SHA-256 hashes, and can be revoked at any time.
      </p>

      <form onSubmit={(event) => void createKey(event)} className="mt-4 space-y-3">
        <div className="flex flex-wrap gap-2">
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={80}
            placeholder="Production CI"
            aria-label="API key name"
            disabled={creating}
            className="min-w-56 flex-1 rounded-md border border-line bg-panel px-3 py-2 text-sm text-ink"
          />
          <input
            type="date"
            value={expiryDate}
            onChange={(event) => setExpiryDate(event.target.value)}
            aria-label="API key expiry date"
            disabled={creating}
            className="rounded-md border border-line bg-panel px-3 py-2 text-sm text-ink"
          />
        </div>
        <fieldset disabled={creating}>
          <legend className="text-xs font-medium text-ink-muted">Scopes</legend>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
            {API_KEY_SCOPES.map((scope) => (
              <label key={scope} className="flex items-center gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={scopes.includes(scope)}
                  onChange={() => toggleScope(scope)}
                  className="size-4 rounded border-line"
                />
                <span className="font-mono text-xs">{scope}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <Button type="submit" disabled={creating || !name.trim() || scopes.length === 0}>
          {creating ? "Creating…" : "Create API key"}
        </Button>
      </form>

      {created && (
        <div className="mt-4 rounded-lg border border-accent/30 bg-accent/5 p-3">
          <p className="text-xs font-medium text-ink">
            Token for {created.name} (shown once)
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input
              type="text"
              readOnly
              value={created.token}
              aria-label="Generated API key"
              className="min-w-56 flex-1 rounded-md border border-line bg-panel px-3 py-1.5 font-mono text-xs text-ink"
            />
            <CopyButton value={created.token} label="Copy API key" />
          </div>
        </div>
      )}

      {loading ? (
        <p className="mt-4 text-sm text-ink-muted">Loading API keys…</p>
      ) : keys.length > 0 ? (
        <ul className="mt-4 divide-y divide-line">
          {keys.map((key) => (
            <li key={key.id} className="flex flex-wrap items-center gap-2 py-3 text-sm">
              <span className="font-medium text-ink">{key.name}</span>
              <Badge tone="neutral" mono>{key.prefix}…</Badge>
              <span className="font-mono text-[11px] text-ink-faint">
                {key.scopes.join(", ")}
              </span>
              <span className="text-xs text-ink-faint">
                {key.lastUsedAt ? `Last used ${formatDate(key.lastUsedAt)}` : "Never used"}
                {key.expiresAt ? ` · Expires ${formatDate(key.expiresAt)}` : ""}
              </span>
              <Button
                type="button"
                size="sm"
                variant="danger-ghost"
                className="ml-auto"
                disabled={revokingId === key.id}
                onClick={() => void revokeKey(key.id)}
              >
                {revokingId === key.id ? "Revoking…" : "Revoke"}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-xs text-ink-faint">No active API keys.</p>
      )}

      {message && <p role="status" className="mt-3 text-sm text-ok">{message}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-err">{error}</p>}
    </Card>
  );
}
