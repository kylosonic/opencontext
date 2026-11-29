"use client";

import { useEffect, useState } from "react";
import type { ConnectorSummary } from "@kylosonic/opencontext-schemas";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

type ConfigurableProvider = "GITHUB" | "LINEAR";

export function WorkspaceConnectorsPanel({ workspaceId }: { workspaceId: string }) {
  const endpoint = `/api/workspaces/${encodeURIComponent(workspaceId)}/connectors`;
  const [connectors, setConnectors] = useState<ConnectorSummary[]>([]);
  const [provider, setProvider] = useState<ConfigurableProvider>("GITHUB");
  const [repo, setRepo] = useState("");
  const [defaultIssueNumber, setDefaultIssueNumber] = useState("");
  const [teamId, setTeamId] = useState("");
  const [token, setToken] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<ConfigurableProvider | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch(endpoint, { headers: { Accept: "application/json" } })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load connectors");
        return (await response.json()) as ConnectorSummary[];
      })
      .then((rows) => {
        if (!cancelled) setConnectors(rows);
      })
      .catch(() => {
        if (!cancelled) setError("Could not load issue-tracker connectors.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [endpoint]);

  async function saveConnector(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (!token.trim() || saving) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const body =
        provider === "GITHUB"
          ? {
              provider,
              repo: repo.trim(),
              token: token.trim(),
              ...(defaultIssueNumber
                ? { defaultIssueNumber: Number(defaultIssueNumber) }
                : {}),
            }
          : { provider, teamId: teamId.trim(), token: token.trim() };
      const response = await fetch(`${endpoint}/${provider.toLowerCase()}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body),
      });
      const payload = (await response.json().catch(() => null)) as
        | (ConnectorSummary & { error?: { message?: string } })
        | null;
      if (!response.ok || !payload?.id) {
        throw new Error(payload?.error?.message ?? "Could not save the connector.");
      }
      setConnectors((current) => [
        payload,
        ...current.filter((item) => item.provider !== payload.provider),
      ]);
      setToken("");
      setMessage(`${provider === "GITHUB" ? "GitHub" : "Linear"} connector saved.`);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not save the connector.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function removeConnector(target: ConfigurableProvider): Promise<void> {
    if (deleting) return;
    setDeleting(target);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch(`${endpoint}/${target.toLowerCase()}`, {
        method: "DELETE",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(payload?.error?.message ?? "Could not remove the connector.");
      }
      setConnectors((current) => current.filter((item) => item.provider !== target));
      setMessage(`${target === "GITHUB" ? "GitHub" : "Linear"} connector removed.`);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not remove the connector.",
      );
    } finally {
      setDeleting(null);
    }
  }

  return (
    <Card aria-busy={loading || saving || deleting !== null}>
      <h2 className="text-base font-semibold text-ink">Issue tracker connectors</h2>
      <p className="mt-1 text-sm text-ink-muted">
        Send evidence-linked job briefs to GitHub issues or Linear. API tokens are
        encrypted at rest and are never returned after saving.
      </p>

      <form onSubmit={(event) => void saveConnector(event)} className="mt-4 space-y-3">
        <label className="block max-w-xs">
          <span className="label-mono mb-1.5 block">Provider</span>
          <select
            value={provider}
            onChange={(event) => setProvider(event.target.value as ConfigurableProvider)}
            disabled={saving}
            className="w-full rounded-md border border-line bg-panel px-3 py-2 text-sm text-ink"
          >
            <option value="GITHUB">GitHub</option>
            <option value="LINEAR">Linear</option>
          </select>
        </label>
        {provider === "GITHUB" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="label-mono mb-1.5 block">Repository</span>
              <input
                value={repo}
                onChange={(event) => setRepo(event.target.value)}
                placeholder="owner/repository"
                aria-label="GitHub repository"
                disabled={saving}
                className="w-full rounded-md border border-line bg-panel px-3 py-2 text-sm text-ink"
              />
            </label>
            <label className="block">
              <span className="label-mono mb-1.5 block">Default issue number (optional)</span>
              <input
                type="number"
                min={1}
                value={defaultIssueNumber}
                onChange={(event) => setDefaultIssueNumber(event.target.value)}
                aria-label="Default GitHub issue number"
                disabled={saving}
                className="w-full rounded-md border border-line bg-panel px-3 py-2 text-sm text-ink"
              />
            </label>
          </div>
        ) : (
          <label className="block max-w-xl">
            <span className="label-mono mb-1.5 block">Linear team UUID</span>
            <input
              value={teamId}
              onChange={(event) => setTeamId(event.target.value)}
              placeholder="00000000-0000-0000-0000-000000000000"
              aria-label="Linear team UUID"
              disabled={saving}
              className="w-full rounded-md border border-line bg-panel px-3 py-2 font-mono text-xs text-ink"
            />
          </label>
        )}
        <label className="block max-w-xl">
          <span className="label-mono mb-1.5 block">API token</span>
          <input
            type="password"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            placeholder={provider === "GITHUB" ? "github_pat_…" : "lin_api_…"}
            aria-label="Connector API token"
            autoComplete="off"
            disabled={saving}
            className="w-full rounded-md border border-line bg-panel px-3 py-2 font-mono text-xs text-ink"
          />
        </label>
        <Button
          type="submit"
          disabled={
            saving ||
            !token.trim() ||
            (provider === "GITHUB" ? !repo.trim() : !teamId.trim())
          }
        >
          {saving ? "Saving…" : `Save ${provider === "GITHUB" ? "GitHub" : "Linear"} connector`}
        </Button>
      </form>

      {loading ? (
        <p className="mt-4 text-sm text-ink-muted">Loading connectors…</p>
      ) : connectors.length > 0 ? (
        <ul className="mt-4 divide-y divide-line">
          {connectors.map((connector) => (
            <li key={connector.id} className="flex flex-wrap items-center gap-2 py-3 text-sm">
              <span className="font-medium text-ink">
                {connector.provider === "GITHUB"
                  ? "GitHub"
                  : connector.provider === "LINEAR"
                    ? "Linear"
                    : "Slack"}
              </span>
              <Badge tone="neutral" mono>{connector.secretPrefix}…</Badge>
              <span className="font-mono text-xs text-ink-muted">
                {String(connector.config.repo ?? connector.config.teamId ?? "Configured")}
              </span>
              {connector.provider !== "SLACK" && (
                <Button
                  type="button"
                  size="sm"
                  variant="danger-ghost"
                  className="ml-auto"
                  disabled={deleting === connector.provider}
                  onClick={() => void removeConnector(connector.provider as ConfigurableProvider)}
                >
                  {deleting === connector.provider ? "Removing…" : "Remove"}
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-xs text-ink-faint">No issue-tracker connectors configured.</p>
      )}

      {message && <p role="status" className="mt-3 text-sm text-ok">{message}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-err">{error}</p>}
    </Card>
  );
}
