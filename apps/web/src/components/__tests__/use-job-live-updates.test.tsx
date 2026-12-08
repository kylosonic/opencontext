// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import type { JobDetail } from "@kylosonic/opencontext-schemas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useJobLiveUpdates } from "@/components/app/use-job-live-updates";

class MockEventSource {
  static instances: MockEventSource[] = [];
  readonly listeners = new Map<string, Set<(event: Event) => void>>();
  close = vi.fn();

  constructor(readonly url: string) {
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: EventListener): void {
    const entries = this.listeners.get(type) ?? new Set();
    entries.add(listener as (event: Event) => void);
    this.listeners.set(type, entries);
  }

  emit(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(new Event(type));
    }
  }
}

function Harness({ initialDetail }: { initialDetail: JobDetail }) {
  const { active, deleted } = useJobLiveUpdates({
    initialDetail,
    router: { refresh: vi.fn() } as never,
  });
  return <span>{`active=${active} deleted=${deleted}`}</span>;
}

const initialDetail = {
  id: "job-1",
  status: "EXTRACTING",
  progress: 10,
  updatedAt: "2026-12-08T00:00:00.000Z",
} as JobDetail;

beforeEach(() => {
  MockEventSource.instances = [];
  Object.defineProperty(globalThis, "EventSource", {
    configurable: true,
    value: MockEventSource,
  });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(initialDetail)));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useJobLiveUpdates", () => {
  it("treats a deleted SSE event as terminal and stops polling", async () => {
    render(<Harness initialDetail={initialDetail} />);
    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));

    act(() => MockEventSource.instances[0]!.emit("deleted"));

    expect(screen.getByText("active=false deleted=true")).toBeTruthy();
    expect(MockEventSource.instances[0]!.close).toHaveBeenCalled();
    const fetchMock = vi.mocked(fetch);
    const callsAtDelete = fetchMock.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(fetchMock).toHaveBeenCalledTimes(callsAtDelete);
  });
});
