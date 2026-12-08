import { describe, expect, it, vi } from "vitest";
import { OpenContextClient, OpenContextError } from "../client.js";

const key = `oc_live_${"a".repeat(43)}`;

describe("OpenContextClient", () => {
  it("normalizes long base URL slash suffixes without regex backtracking", () => {
    const client = new OpenContextClient({
      baseUrl: `https://app.test${"/".repeat(100_000)}`,
      apiKey: key,
    });
    expect(client.baseUrl).toBe("https://app.test");
  });

  it("sends bearer auth for URL imports and returns the job id", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ id: "job-1" }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const client = new OpenContextClient({
      baseUrl: "https://app.test",
      apiKey: key,
      fetch: fetchMock as typeof fetch,
    });

    await expect(client.importUrl("https://media.test/demo.mp4")).resolves.toEqual({
      id: "job-1",
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe("https://app.test/api/imports/url");
    expect(new Headers(init.headers).get("Authorization")).toBe(`Bearer ${key}`);
  });

  it("maps API failures to typed errors", async () => {
    const client = new OpenContextClient({
      baseUrl: "https://app.test",
      apiKey: key,
      fetch: vi.fn(async () =>
        new Response(
          JSON.stringify({ error: { code: "FORBIDDEN", message: "No access" } }),
          { status: 403, headers: { "Content-Type": "application/json" } },
        ),
      ) as typeof fetch,
    });
    await expect(client.getJob("job-1")).rejects.toEqual(
      expect.objectContaining<Partial<OpenContextError>>({
        status: 403,
        code: "FORBIDDEN",
        message: "No access",
      }),
    );
  });

  it("uploads a small file through the presigned target and completes it", async () => {
    const calls: Array<{ url: string; method: string; auth: string | null }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({
        url,
        method: init?.method ?? "GET",
        auth: new Headers(init?.headers).get("Authorization"),
      });
      if (url.endsWith("/api/uploads")) {
        return Response.json({
          uploadId: "upload-1",
          method: "PUT",
          url: "https://storage.test/signed",
          headers: { "Content-Type": "video/mp4" },
          expiresAt: new Date().toISOString(),
        });
      }
      if (url === "https://storage.test/signed") return new Response(null, { status: 200 });
      return Response.json({ id: "job-1", status: "QUEUED" }, { status: 201 });
    });
    const client = new OpenContextClient({
      baseUrl: "https://app.test",
      apiKey: key,
      fetch: fetchMock as typeof fetch,
    });

    await expect(
      client.uploadFile(new Blob(["video"], { type: "video/mp4" }), {
        filename: "demo.mp4",
      }),
    ).resolves.toEqual(expect.objectContaining({ id: "job-1" }));

    expect(calls[1]).toEqual({
      url: "https://storage.test/signed",
      method: "PUT",
      auth: null,
    });
    expect(calls[2]).toEqual({
      url: "https://app.test/api/uploads/upload-1/complete",
      method: "POST",
      auth: `Bearer ${key}`,
    });
  });

  it("uploads large files in ordered chunks", async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.endsWith("/api/uploads/multipart")) {
        return Response.json({
          uploadId: "upload-2",
          chunkSizeBytes: 2,
          totalParts: 2,
          expiresAt: new Date().toISOString(),
        });
      }
      if (url.includes("/chunks/")) return Response.json({ partNumber: 1 });
      return Response.json({ id: "job-2", status: "QUEUED" }, { status: 201 });
    });
    const client = new OpenContextClient({
      baseUrl: "https://app.test",
      apiKey: key,
      fetch: fetchMock as typeof fetch,
      multipartThresholdBytes: 1,
    });

    await client.uploadFile(new Blob(["abcd"], { type: "video/mp4" }), {
      filename: "large.mp4",
      chunkSizeBytes: 2,
    });

    expect(calls).toEqual([
      "POST https://app.test/api/uploads/multipart",
      "POST https://app.test/api/uploads/upload-2/chunks/1/sign",
      "PUT https://app.test/api/uploads/upload-2/chunks/1",
      "POST https://app.test/api/uploads/upload-2/chunks/2/sign",
      "PUT https://app.test/api/uploads/upload-2/chunks/2",
      "POST https://app.test/api/uploads/upload-2/complete",
    ]);
  });

  it("uploads multipart parts directly to signed storage and confirms them", async () => {
    const calls: Array<{ url: string; method: string; auth: string | null }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({
        url,
        method: init?.method ?? "GET",
        auth: new Headers(init?.headers).get("Authorization"),
      });
      if (url.endsWith("/api/uploads/multipart")) {
        return Response.json({
          uploadId: "upload-s3",
          chunkSizeBytes: 5,
          totalParts: 1,
          expiresAt: new Date().toISOString(),
        });
      }
      if (url.endsWith("/chunks/1/sign")) {
        return Response.json({ url: "https://storage.test/part-1", expiresInSec: 900 });
      }
      if (url === "https://storage.test/part-1") return new Response(null, { status: 200 });
      if (url.endsWith("/chunks/1/confirm")) {
        return Response.json({ partNumber: 1, etag: '"etag"', sizeBytes: 5 });
      }
      return Response.json({ id: "job-s3", status: "QUEUED" }, { status: 201 });
    });
    const client = new OpenContextClient({
      baseUrl: "https://app.test",
      apiKey: key,
      fetch: fetchMock as typeof fetch,
      multipartThresholdBytes: 1,
    });
    await client.uploadFile(new Blob(["abcde"], { type: "video/mp4" }), {
      filename: "direct.mp4",
    });
    expect(calls).toEqual([
      expect.objectContaining({ method: "POST", url: "https://app.test/api/uploads/multipart" }),
      expect.objectContaining({
        method: "POST",
        url: "https://app.test/api/uploads/upload-s3/chunks/1/sign",
      }),
      { url: "https://storage.test/part-1", method: "PUT", auth: null },
      expect.objectContaining({
        method: "POST",
        url: "https://app.test/api/uploads/upload-s3/chunks/1/confirm",
      }),
      expect.objectContaining({
        method: "POST",
        url: "https://app.test/api/uploads/upload-s3/complete",
      }),
    ]);
  });

  it("falls back to polling when the SSE endpoint is unavailable", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/events")) return new Response(null, { status: 503 });
      return Response.json({
        id: "job-1",
        status: "COMPLETED",
        progress: 100,
      });
    });
    const client = new OpenContextClient({
      baseUrl: "https://app.test",
      apiKey: key,
      fetch: fetchMock as typeof fetch,
      pollIntervalMs: 100,
    });

    await expect(client.waitForJob("job-1", { timeoutMs: 1_000 })).resolves.toEqual(
      expect.objectContaining({ status: "COMPLETED" }),
    );
  });
});
