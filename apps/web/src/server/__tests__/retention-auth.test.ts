import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { retentionSweepMock } = vi.hoisted(() => ({
  retentionSweepMock: vi.fn(),
}));

vi.mock("@/server/queue", () => ({
  retentionSweep: retentionSweepMock,
}));

import { POST as retentionSweepRoute } from "@/app/api/admin/retention-sweep/route";
import { resetRateLimits } from "@/server/security/rate-limit";

const OPS_TOKEN = "operations-retention-token-at-least-16";
const WORKER_TOKEN = "worker-retention-token-at-least-16";

function request(authorization?: string): Request {
  return new Request("http://test.local/api/admin/retention-sweep", {
    method: "POST",
    headers: authorization ? { Authorization: `Bearer ${authorization}` } : undefined,
  });
}

beforeEach(async () => {
  retentionSweepMock.mockReset();
  retentionSweepMock.mockResolvedValue({ scanned: 0, deleted: 0 });
  vi.stubEnv("RATE_LIMIT_BACKEND", "memory");
  vi.stubEnv("OPS_API_TOKEN", OPS_TOKEN);
  vi.stubEnv("WORKER_API_TOKEN", WORKER_TOKEN);
  await resetRateLimits();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("retention sweep authentication", () => {
  it("accepts the dedicated operations token", async () => {
    const response = await retentionSweepRoute(request(OPS_TOKEN));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ scanned: 0, deleted: 0 });
    expect(retentionSweepMock).toHaveBeenCalledOnce();
  });

  it("rejects missing and worker-only credentials without sweeping", async () => {
    const missing = await retentionSweepRoute(request());
    const worker = await retentionSweepRoute(request(WORKER_TOKEN));

    expect(missing.status).toBe(401);
    expect(worker.status).toBe(401);
    expect((await missing.json()).error.code).toBe("WORKER_UNAUTHORIZED");
    expect((await worker.json()).error.code).toBe("WORKER_UNAUTHORIZED");
    expect(retentionSweepMock).not.toHaveBeenCalled();
  });
});
