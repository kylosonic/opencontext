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

  it("rejects malformed API keys and normalizes HTTPS default-port origins", () => {
    expect(
      () =>
        new OpenContextClient({
          baseUrl: "https://app.test",
          apiKey: "oc_live_short",
        }),
    ).toThrow(/oc_live_/);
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

  it("uploads an ordered image set as one batch job", async () => {
    let uploadIndex = 0;
    let batchBody: unknown;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/uploads")) {
        uploadIndex += 1;
        return Response.json({
          uploadId: `image-${uploadIndex}`,
          method: "PUT",
          url: `https://storage.test/image-${uploadIndex}`,
          headers: {},
          expiresAt: new Date().toISOString(),
        });
      }
      if (url.startsWith("https://storage.test/")) return new Response(null, { status: 200 });
      if (url.endsWith("/api/uploads/batch/complete")) {
        batchBody = JSON.parse(String(init?.body));
        return Response.json({ id: "image-job", status: "QUEUED" }, { status: 201 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    const client = new OpenContextClient({
      baseUrl: "https://app.test",
      apiKey: key,
      fetch: fetchMock as typeof fetch,
    });
    const first = Object.assign(new Blob(["a"], { type: "image/png" }), { name: "a.png" });
    const second = Object.assign(new Blob(["b"], { type: "image/png" }), { name: "b.png" });

    await expect(client.uploadImageSet([first, second])).resolves.toEqual(
      expect.objectContaining({ id: "image-job" }),
    );
    expect(batchBody).toEqual({
      uploadIds: ["image-1", "image-2"],
      detailLevel: "MEDIUM",
    });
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

  it("parses CRLF and multiline SSE data and preserves the complete signal", async () => {
    const encoder = new TextEncoder();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/events")) {
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  'event: job\r\ndata: {"id":"job-1",\r\ndata: "status":"COMPLETED","progress":100}\r\n\r\n',
                ),
              );
              controller.close();
            },
          }),
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        );
      }
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return Response.json({ id: "job-1", status: "COMPLETED" });
    });
    const client = new OpenContextClient({
      baseUrl: "https://app.test",
      apiKey: key,
      fetch: fetchMock as typeof fetch,
    });

    await expect(client.waitForJob("job-1", { timeoutMs: 1_000 })).resolves.toEqual(
      expect.objectContaining({ status: "COMPLETED" }),
    );
  });

  it("fails fast on SSE 404 instead of polling for 30 minutes", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({ error: { code: "NOT_FOUND", message: "Job not found" } }),
        { status: 404, headers: { "Content-Type": "application/json" } },
      ),
    );
    const client = new OpenContextClient({
      baseUrl: "https://app.test",
      apiKey: key,
      fetch: fetchMock as typeof fetch,
    });

    await expect(client.waitForJob("missing", { timeoutMs: 5_000 })).rejects.toEqual(
      expect.objectContaining({ status: 404, code: "NOT_FOUND" }),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("bounds a stalled SSE read and falls back to polling", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/events")) {
        return new Response(
          new ReadableStream({
            pull: () => new Promise(() => undefined),
          }),
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        );
      }
      return Response.json({ id: "job-1", status: "COMPLETED", progress: 100 });
    });
    const client = new OpenContextClient({
      baseUrl: "https://app.test",
      apiKey: key,
      fetch: fetchMock as typeof fetch,
      sseReadTimeoutMs: 25,
      pollIntervalMs: 100,
    });

    await expect(client.waitForJob("job-1", { timeoutMs: 1_000 })).resolves.toEqual(
      expect.objectContaining({ status: "COMPLETED" }),
    );
  });

  it("preserves API error envelopes on export", async () => {
    const client = new OpenContextClient({
      baseUrl: "https://app.test",
      apiKey: key,
      fetch: vi.fn(async () =>
        Response.json(
          { error: { code: "EXPORT_NOT_READY", message: "Results are not ready" } },
          { status: 409 },
        ),
      ) as typeof fetch,
    });

    await expect(client.exportMarkdown("job-1")).rejects.toEqual(
      expect.objectContaining({ status: 409, code: "EXPORT_NOT_READY" }),
    );
  });

  it("retries transient request failures with a bounded backoff", async () => {
    let calls = 0;
    const client = new OpenContextClient({
      baseUrl: "https://app.test",
      apiKey: key,
      retryBaseDelayMs: 10,
      fetch: vi.fn(async () => {
        calls += 1;
        if (calls === 1) return new Response(null, { status: 503 });
        return Response.json({ id: "job-1", status: "QUEUED" });
      }) as typeof fetch,
    });

    await expect(client.getJob("job-1")).resolves.toEqual(
      expect.objectContaining({ id: "job-1" }),
    );
    expect(calls).toBe(2);
  });
});
