"use client";

import { useState } from "react";
import type { GitHubConnectorAction } from "@kylosonic/opencontext-schemas";
import { CopyButton } from "@/components/results/copy-button";
import { Button } from "@/components/ui/button";

type GithubActionKind = GitHubConnectorAction["action"];

export function ConnectorExportPanel({
  jobId,
  workspaceName,
}: {
  jobId: string;
  workspaceName?: string | null;
}) {
  const [githubAction, setGithubAction] = useState<GithubActionKind>("create_issue");
  const [pullRequestNumber, setPullRequestNumber] = useState("");
  const [busy, setBusy] = useState<"github" | "linear" | null>(null);
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const [prefillUrl, setPrefillUrl] = useState<string | null>(null);
  const [brief, setBrief] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function sendGithub(): Promise<void> {
    if (busy) return;
    setBusy("github");
    setError(null);
    setMessage(null);
    setCreatedUrl(null);
    setPrefillUrl(null);
    setBrief(null);
    try {
      const action: GitHubConnectorAction =
        githubAction === "comment_pull_request"
          ? {
              action: githubAction,
              pullRequestNumber: Number(pullRequestNumber),
            }
          : { action: githubAction };
      const response = await fetch(
        `/api/jobs/${encodeURIComponent(jobId)}/connectors/github`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(action),
        },
      );
      const payload = (await response.json().catch(() => null)) as
        | {
            kind?: "created" | "prefill";
            url?: string | null;
            brief?: string;
            error?: { message?: string };
          }
        | null;
      if (!response.ok || !payload?.kind) {
        throw new Error(payload?.error?.message ?? "Could not send to GitHub.");
      }
      if (payload.kind === "created") {
        setCreatedUrl(payload.url ?? null);
        setMessage("GitHub item created.");
      } else {
        setPrefillUrl(payload.url ?? null);
        setBrief(payload.brief ?? null);
        setMessage(
          payload.url
            ? "GitHub issue draft prepared."
            : "The brief is too long for a GitHub prefill URL — copy it instead.",
        );
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not send to GitHub.");
    } finally {
      setBusy(null);
    }
  }

  async function sendLinear(): Promise<void> {
    if (busy) return;
    setBusy("linear");
    setError(null);
    setMessage(null);
    setCreatedUrl(null);
    try {
      const response = await fetch(
        `/api/jobs/${encodeURIComponent(jobId)}/connectors/linear`,
        { method: "POST", headers: { Accept: "application/json" } },
      );
      const payload = (await response.json().catch(() => null)) as
        | { url?: string; externalId?: string; error?: { message?: string } }
        | null;
      if (!response.ok || !payload?.url) {
        throw new Error(payload?.error?.message ?? "Could not create a Linear issue.");
      }
      setCreatedUrl(payload.url);
      setMessage(`Linear issue ${payload.externalId ?? "created"}.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not send to Linear.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <details className="relative">
      <summary className="inline-flex h-9 cursor-pointer list-none items-center rounded-md border border-line bg-panel px-3 text-xs font-medium text-ink transition-colors hover:bg-panel-muted">
        Send to{workspaceName ? ` ${workspaceName}` : ""}…
      </summary>
      <div className="absolute right-0 z-30 mt-2 w-[min(90vw,28rem)] rounded-lg border border-line bg-panel p-4 shadow-lg">
        <p className="text-sm font-semibold text-ink">Send evidence brief</p>
        <p className="mt-1 text-xs leading-relaxed text-ink-muted">
          Uses this job&apos;s team connector. Credentials stay on the server.
        </p>

        <div className="mt-3 space-y-2">
          <label className="block">
            <span className="label-mono mb-1 block">GitHub action</span>
            <select
              value={githubAction}
              onChange={(event) => setGithubAction(event.target.value as GithubActionKind)}
              disabled={busy !== null}
              className="w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-sm text-ink"
            >
              <option value="create_issue">Create issue</option>
              <option value="prefill">Prepare issue for review</option>
              <option value="comment_pull_request">Comment on pull request</option>
            </select>
          </label>
          {githubAction === "comment_pull_request" && (
            <input
              type="number"
              min={1}
              value={pullRequestNumber}
              onChange={(event) => setPullRequestNumber(event.target.value)}
              placeholder="Pull request number"
              aria-label="GitHub pull request number"
              disabled={busy !== null}
              className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink"
            />
          )}
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={
              busy !== null ||
              (githubAction === "comment_pull_request" &&
                (!pullRequestNumber || Number(pullRequestNumber) < 1))
            }
            onClick={() => void sendGithub()}
          >
            {busy === "github" ? "Sending…" : "Send to GitHub"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={busy !== null}
            onClick={() => void sendLinear()}
          >
            {busy === "linear" ? "Creating…" : "Create Linear issue"}
          </Button>
        </div>

        {createdUrl && (
          <a
            href={createdUrl}
            target="_blank"
            rel="noreferrer"
            className="mt-3 block text-xs font-medium text-accent underline-offset-2 hover:underline"
          >
            Open created issue →
          </a>
        )}
        {prefillUrl && (
          <a
            href={prefillUrl}
            target="_blank"
            rel="noreferrer"
            className="mt-3 block text-xs font-medium text-accent underline-offset-2 hover:underline"
          >
            Open prefilled GitHub issue →
          </a>
        )}
        {brief && (
          <div className="mt-3">
            <CopyButton value={brief} label="Copy full brief" />
          </div>
        )}
        {message && <p role="status" className="mt-3 text-xs text-ok">{message}</p>}
        {error && <p role="alert" className="mt-3 text-xs text-err">{error}</p>}
      </div>
    </details>
  );
}
