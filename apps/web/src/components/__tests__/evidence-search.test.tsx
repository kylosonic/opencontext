// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EvidenceSearch } from "@/components/app/evidence-search";

const hit = (jobId: string, snippet: string) => ({
  jobId,
  jobDisplayName: `Job ${jobId}`,
  workspaceId: null,
  workspaceName: null,
  jobStatus: "COMPLETED" as const,
  sourceType: "transcript" as const,
  evidenceId: `E-${jobId}`,
  timestampSec: 1,
  snippet,
  certainty: "OBSERVED" as const,
  createdAt: "2026-12-08T00:00:00.000Z",
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("EvidenceSearch", () => {
  it("discards a stale load-more response after filters change", async () => {
    const user = userEvent.setup();
    const stale = {
      resolve: null as ((response: Response) => void) | null,
    };
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = new URL(String(input), "https://app.test");
      if (url.searchParams.get("cursor")) {
        return new Promise<Response>((resolve) => {
          stale.resolve = resolve;
        });
      }
      if (url.searchParams.get("source") === "transcript") {
        return Response.json({
          hits: [hit("new", "fresh transcript result")],
          nextCursor: null,
        });
      }
      return Response.json({
        hits: [hit("initial", "initial result")],
        nextCursor: "cursor-1",
      });
    });

    render(<EvidenceSearch workspaces={[]} />);
    await user.type(screen.getByLabelText("Search evidence"), "save");
    await screen.findByText("initial result");
    await user.click(screen.getByRole("button", { name: "Load more" }));

    await user.click(screen.getByRole("button", { name: "Transcript" }));
    await screen.findByText("fresh transcript result");

    stale.resolve?.(Response.json({
      hits: [hit("stale", "stale result from an old filter")],
      nextCursor: "cursor-2",
    }));

    await waitFor(() => {
      expect(screen.queryByText("stale result from an old filter")).toBeNull();
    });
  });
});
