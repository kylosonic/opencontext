"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  EVIDENCE_SEARCH_SOURCES,
  type EvidenceSearchHit,
  type EvidenceSearchResponse,
  type EvidenceSearchSource,
} from "@kylosonic/opencontext-schemas";
import { formatClock } from "@/components/results/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cx } from "@/components/ui/cx";

interface WorkspaceChoice {
  id: string;
  name: string;
}

const SOURCE_LABELS: Record<EvidenceSearchSource, string> = {
  all: "All",
  transcript: "Transcript",
  ocr: "OCR",
  visual: "Visual",
};

function fingerprint(hit: EvidenceSearchHit): string {
  return `${hit.sourceType}:${hit.evidenceId}`;
}

function HighlightedText({ text, query }: { text: string; query: string }) {
  if (!query.trim()) return <>{text}</>;
  const escaped = query.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "gi"));
  return (
    <>
      {parts.map((part, index) =>
        part.toLocaleLowerCase() === query.trim().toLocaleLowerCase() ? (
          <mark
            key={`${part}-${index}`}
            className="rounded-sm bg-warn-bg px-0.5 text-ink"
          >
            {part}
          </mark>
        ) : (
          <span key={`${part}-${index}`}>{part}</span>
        ),
      )}
    </>
  );
}

export function EvidenceSearch({ workspaces }: { workspaces: WorkspaceChoice[] }) {
  const [query, setQuery] = useState("");
  const [workspaceId, setWorkspaceId] = useState("");
  const [source, setSource] = useState<EvidenceSearchSource>("all");
  const [hits, setHits] = useState<EvidenceSearchHit[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestEpochRef = useRef(0);
  const loadMoreControllerRef = useRef<AbortController | null>(null);
  const trimmedQuery = query.trim();

  function resetPagination(): void {
    loadMoreControllerRef.current?.abort();
    loadMoreControllerRef.current = null;
    setLoadingMore(false);
  }

  useEffect(() => {
    if (trimmedQuery.length < 2) return;
    const epoch = ++requestEpochRef.current;
    loadMoreControllerRef.current?.abort();
    loadMoreControllerRef.current = null;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      const params = new URLSearchParams({ q: trimmedQuery, source, limit: "20" });
      if (workspaceId) params.set("workspaceId", workspaceId);
      void fetch(`/api/search?${params.toString()}`, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      })
        .then(async (response) => {
          const payload = (await response.json().catch(() => null)) as
            | (EvidenceSearchResponse & { error?: { message?: string } })
            | null;
          if (!response.ok || !payload?.hits) {
            throw new Error(payload?.error?.message ?? "Could not search evidence.");
          }
          if (epoch !== requestEpochRef.current) return;
          setHits(payload.hits);
          setNextCursor(payload.nextCursor);
        })
        .catch((caught) => {
          if (controller.signal.aborted || epoch !== requestEpochRef.current) return;
          setHits([]);
          setNextCursor(null);
          setError(caught instanceof Error ? caught.message : "Could not search evidence.");
        })
        .finally(() => {
          if (epoch === requestEpochRef.current) setLoading(false);
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      loadMoreControllerRef.current?.abort();
    };
  }, [trimmedQuery, workspaceId, source]);

  function updateQuery(value: string): void {
    resetPagination();
    setQuery(value);
    if (value.trim().length < 2) {
      requestEpochRef.current += 1;
      loadMoreControllerRef.current?.abort();
      loadMoreControllerRef.current = null;
      setHits([]);
      setNextCursor(null);
      setLoading(false);
      setError(null);
    }
  }

  async function loadMore(): Promise<void> {
    if (!nextCursor || loadingMore) return;
    const epoch = requestEpochRef.current;
    const controller = new AbortController();
    loadMoreControllerRef.current?.abort();
    loadMoreControllerRef.current = controller;
    setLoadingMore(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        q: trimmedQuery,
        source,
        limit: "20",
        cursor: nextCursor,
      });
      if (workspaceId) params.set("workspaceId", workspaceId);
      const response = await fetch(`/api/search?${params.toString()}`, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      const payload = (await response.json().catch(() => null)) as
        | (EvidenceSearchResponse & { error?: { message?: string } })
        | null;
      if (!response.ok || !payload?.hits) {
        throw new Error(payload?.error?.message ?? "Could not load more results.");
      }
      if (controller.signal.aborted || epoch !== requestEpochRef.current) return;
      setHits((current) => {
        const seen = new Set(current.map(fingerprint));
        return [...current, ...payload.hits.filter((hit) => !seen.has(fingerprint(hit)))];
      });
      setNextCursor(payload.nextCursor);
    } catch (caught) {
      if (controller.signal.aborted || epoch !== requestEpochRef.current) return;
      setError(caught instanceof Error ? caught.message : "Could not load more results.");
    } finally {
      if (epoch === requestEpochRef.current) {
        if (loadMoreControllerRef.current === controller) {
          loadMoreControllerRef.current = null;
        }
        setLoadingMore(false);
      }
    }
  }

  return (
    <div className="space-y-5">
      <Card>
        <div className="space-y-4">
          <label className="block">
            <span className="label-mono mb-2 block">Search evidence</span>
            <input
              type="search"
              value={query}
              onChange={(event) => updateQuery(event.target.value)}
              minLength={2}
              maxLength={200}
              placeholder="Find a button, error message, spoken phrase, or scene…"
              aria-label="Search evidence"
              className="w-full rounded-md border border-line bg-panel px-3 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
            />
          </label>

          <div className="flex flex-wrap items-end gap-3">
            <label>
              <span className="label-mono mb-1.5 block">Scope</span>
              <select
                value={workspaceId}
                onChange={(event) => {
                  resetPagination();
                  setWorkspaceId(event.target.value);
                }}
                aria-label="Search scope"
                className="rounded-md border border-line bg-panel px-3 py-2 text-sm text-ink"
              >
                <option value="">All accessible jobs</option>
                <option value="personal">Personal only</option>
                {workspaces.map((workspace) => (
                  <option key={workspace.id} value={workspace.id}>
                    Team: {workspace.name}
                  </option>
                ))}
              </select>
            </label>

            <div role="group" aria-label="Evidence source" className="flex flex-wrap gap-1">
              {EVIDENCE_SEARCH_SOURCES.map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-pressed={source === item}
                  onClick={() => {
                    resetPagination();
                    setSource(item);
                  }}
                  className={cx(
                    "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                    source === item
                      ? "border-accent bg-accent text-on-accent"
                      : "border-line bg-panel text-ink-muted hover:text-ink",
                  )}
                >
                  {SOURCE_LABELS[item]}
                </button>
              ))}
            </div>
          </div>
        </div>
      </Card>

      {trimmedQuery.length < 2 ? (
        <Card>
          <p className="text-sm text-ink-muted">
            Enter at least two characters. Search covers job names, transcripts,
            OCR text, scene titles, descriptions, and visible text.
          </p>
        </Card>
      ) : loading && hits.length === 0 ? (
        <Card aria-busy="true">
          <p className="text-sm text-ink-muted">Searching accessible evidence…</p>
        </Card>
      ) : error ? (
        <Card role="alert" className="border-err-bg">
          <p className="text-sm text-err">{error}</p>
        </Card>
      ) : hits.length === 0 ? (
        <Card>
          <p className="text-sm font-medium text-ink">No matching evidence</p>
          <p className="mt-1 text-sm text-ink-muted">
            Try a shorter phrase or broaden the scope and source filters.
          </p>
        </Card>
      ) : (
        <div className="space-y-3" aria-live="polite">
          <p className="text-xs text-ink-faint">
            Showing {hits.length} {hits.length === 1 ? "match" : "matches"}
            {loading ? " · updating…" : ""}
          </p>
          <ul aria-label="Evidence search results" className="space-y-3">
            {hits.map((hit) => {
              const jobHref = `/app/jobs/${encodeURIComponent(hit.jobId)}${
                hit.timestampSec !== null ? `?t=${encodeURIComponent(hit.timestampSec)}` : ""
              }`;
              return (
                <li key={fingerprint(hit)}>
                  <Card className="p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="neutral" mono>{hit.sourceType}</Badge>
                      {hit.timestampSec !== null && (
                        <Badge tone="accent" mono>
                          {formatClock(hit.timestampSec)}
                        </Badge>
                      )}
                      {hit.certainty && hit.certainty !== "OBSERVED" && (
                        <Badge tone="warning">{hit.certainty}</Badge>
                      )}
                      {hit.workspaceName && (
                        <Badge tone="neutral">{hit.workspaceName}</Badge>
                      )}
                    </div>
                    <p className="mt-3 text-sm leading-relaxed text-ink">
                      <HighlightedText text={hit.snippet} query={trimmedQuery} />
                    </p>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-ink-faint">{hit.jobDisplayName}</span>
                      <Link
                        href={jobHref}
                        className="text-xs font-medium text-accent underline-offset-2 hover:underline"
                      >
                        Open evidence {hit.timestampSec !== null ? "at timestamp" : "in job"} →
                      </Link>
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
          {nextCursor && (
            <div className="flex justify-center pt-1">
              <Button
                type="button"
                variant="secondary"
                disabled={loadingMore}
                onClick={() => void loadMore()}
              >
                {loadingMore ? "Loading…" : "Load more"}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
