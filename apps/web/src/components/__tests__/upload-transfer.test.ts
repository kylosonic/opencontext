// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  uploadResumableFile,
  UploadRequestError,
} from "@/components/app/upload-transfer";

class MockXhr {
  static instances: MockXhr[] = [];
  status = 0;
  responseText = "";
  withCredentials = false;
  upload = { onprogress: null as ((event: ProgressEvent) => void) | null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  readonly headers = new Map<string, string>();

  constructor() {
    MockXhr.instances.push(this);
  }

  open = vi.fn();
  setRequestHeader = vi.fn((name: string, value: string) => {
    this.headers.set(name, value);
  });
  getResponseHeader = vi.fn((name: string) =>
    name.toLowerCase() === "retry-after" ? "0" : null,
  );
  abort = vi.fn(() => this.onabort?.());
  send = vi.fn((body: Blob) => {
    if (MockXhr.instances.length === 1) {
      this.status = 429;
      this.responseText = JSON.stringify({
        error: { code: "RATE_LIMITED", message: "Slow down" },
      });
    } else {
      this.status = 200;
      this.upload.onprogress?.({
        lengthComputable: true,
        loaded: body.size,
      } as ProgressEvent);
    }
    queueMicrotask(() => this.onload?.());
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  MockXhr.instances = [];
});

describe("uploadResumableFile", () => {
  it("retries a transient chunk failure with structured details", async () => {
    vi.stubGlobal("XMLHttpRequest", MockXhr);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/api/uploads/multipart")) {
          return Response.json({
            uploadId: "upload-1",
            chunkSizeBytes: 4,
            totalParts: 1,
          });
        }
        if (url.endsWith("/sign")) return Response.json({ url: null });
        if (url.endsWith("/confirm")) return Response.json({ partNumber: 1 });
        throw new Error(`Unexpected URL: ${url}`);
      }),
    );

    const file = new File(["abcd"], "demo.webm", { type: "video/webm" });
    const uploadId = await uploadResumableFile(file, {
      detailLevel: "MEDIUM",
      isAborted: () => false,
      onSessionCreated: vi.fn(),
      onProgress: vi.fn(),
      registerAbort: vi.fn(),
    });

    expect(uploadId).toBe("upload-1");
    expect(MockXhr.instances).toHaveLength(2);
    expect(MockXhr.instances[0]!.status).toBe(429);

    const retryable = new UploadRequestError("RATE_LIMITED", "Slow down", 429, 1_000);
    expect(retryable).toMatchObject({
      code: "RATE_LIMITED",
      status: 429,
      retryAfterMs: 1_000,
    });
  });
});
