// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

import { EvidenceSearch } from "@/components/app/evidence-search";
import { JobDetailClient } from "@/components/app/job-detail";

const HIT = {
  jobId: "job-search-1",
  jobDisplayName: "Checkout walkthrough",
  workspaceId: "ws-1",
  workspaceName: "Product",
  jobStatus: "COMPLETED" as const,
  sourceType: "transcript" as const,
  evidenceId: "seg-1",
  timestampSec: 12.5,
  snippet: "Checkout failed after submit",
  certainty: "OBSERVED" as const,
  createdAt: "2026-11-29T12:00:00.000Z",
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("evidence search UI", () => {
  it("searches accessible evidence, highlights the query, and links to the timestamp", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ hits: [HIT], nextCursor: null }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    render(<EvidenceSearch workspaces={[{ id: "ws-1", name: "Product" }]} />);

    await user.type(screen.getByLabelText("Search evidence"), "Checkout");
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/api/search?"),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
    await waitFor(() => {
      expect(screen.getByText("Checkout walkthrough")).toBeTruthy();
    });
    expect(
      screen
        .getByRole("link", { name: /Open evidence at timestamp/ })
        .getAttribute("href"),
    ).toBe("/app/jobs/job-search-1?t=12.5");
    expect(screen.getByText("Checkout", { selector: "mark" })).toBeTruthy();
  });

  it("sends source and scope filters and exposes pagination", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ hits: [HIT], nextCursor: "next-page-token" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    render(<EvidenceSearch workspaces={[{ id: "ws-1", name: "Product" }]} />);
    await user.type(screen.getByLabelText("Search evidence"), "Checkout");
    await user.selectOptions(screen.getByLabelText("Search scope"), "ws-1");
    await user.click(screen.getByRole("button", { name: "Visual" }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringMatching(/source=visual/),
        expect.anything(),
      );
    });
    await user.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("cursor=next-page-token"),
        expect.anything(),
      );
    });
  });

  it("honors a timestamp deep link in the job detail viewer", () => {
    render(
      <JobDetailClient
        initialTimestampSec={12.5}
        detail={{
          id: "job-search-1",
          displayName: "Checkout walkthrough",
          status: "COMPLETED",
          detailLevel: "MEDIUM",
          progress: 100,
          stageStates: [
            { stage: "EXTRACTING", status: "SUCCEEDED", attempt: 1 },
            { stage: "TRANSCRIBING", status: "SUCCEEDED", attempt: 1 },
            { stage: "ANALYZING", status: "SUCCEEDED", attempt: 1 },
            { stage: "AGGREGATING", status: "SUCCEEDED", attempt: 1 },
            { stage: "GENERATING_CONTEXT", status: "SUCCEEDED", attempt: 1 },
          ],
          error: null,
          errorStage: null,
          failureKind: "NONE",
          retryCount: 0,
          retryAllowed: false,
          canManage: false,
          workspaceId: null,
          workspaceName: null,
          source: {
            kind: "video",
            key: "jobs/job-search-1/source.mp4",
            ext: "mp4",
            sizeBytes: 1024,
            durationSec: 30,
            audioPresent: true,
            assets: [],
          },
          createdAt: "2026-11-29T12:00:00.000Z",
          updatedAt: "2026-11-29T12:01:00.000Z",
          completedAt: "2026-11-29T12:01:00.000Z",
          expiresAt: "2026-12-13T12:01:00.000Z",
          retentionNote: "Retained for 14 days.",
        }}
        resultView={{
          formatVersion: 2,
          markdown: "# Checkout walkthrough\n",
          json: { formatVersion: 2, evidenceVersion: 1, evidence: [] },
          transcript: [],
          observations: [],
          ocr: [],
          timeline: [],
        }}
        sourceUrl={null}
        canManage={false}
      />,
    );
    expect(screen.getByText(/Selected 00:12/)).toBeTruthy();
  });
});
