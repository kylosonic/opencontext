import type {
  DetailLevel,
  JobDetail,
  JobSummary,
  JobStatus,
  UploadIntentResponse,
} from "@kylosonic/opencontext-schemas";

const DEFAULT_POLL_INTERVAL_MS = 2_000;
const DEFAULT_WAIT_TIMEOUT_MS = 30 * 60_000;
const DEFAULT_MULTIPART_THRESHOLD = 5 * 1024 * 1024;
const TERMINAL_STATUSES = new Set<JobStatus>(["COMPLETED", "PARTIAL", "FAILED"]);

export interface OpenContextClientOptions {
  baseUrl: string;
  apiKey: string;
  fetch?: typeof globalThis.fetch;
  pollIntervalMs?: number;
  waitTimeoutMs?: number;
  multipartThresholdBytes?: number;
}

export type UploadSource = Blob & { name?: string };

export interface UploadFileOptions {
  filename?: string;
  mime?: string;
  detailLevel?: DetailLevel;
  workspaceId?: string;
  chunkSizeBytes?: number;
  signal?: AbortSignal;
}

export interface WaitForJobOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  pollIntervalMs?: number;
}

export class OpenContextError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "OpenContextError";
    this.status = status;
    this.code = code;
  }
}

export function isTerminalJobStatus(status: JobStatus): boolean {
  return TERMINAL_STATUSES.has(status);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      },
      { once: true },
    );
  });
}

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}

/** Thin, zero-HTTP-dependency client backed by the platform fetch implementation. */
export class OpenContextClient {
  readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly pollIntervalMs: number;
  private readonly waitTimeoutMs: number;
  private readonly multipartThresholdBytes: number;

  constructor(options: OpenContextClientOptions) {
    const baseUrl = stripTrailingSlashes(options.baseUrl.trim());
    if (!/^https?:\/\//i.test(baseUrl)) {
      throw new Error("OpenContext baseUrl must be an HTTP(S) URL");
    }
    if (!/^oc_live_[A-Za-z0-9_-]{32,256}$/.test(options.apiKey)) {
      throw new Error("OpenContext API key must use the oc_live_ format");
    }
    this.baseUrl = baseUrl;
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    if (!this.fetchImpl) throw new Error("A fetch implementation is required");
    this.pollIntervalMs = Math.max(100, options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS);
    this.waitTimeoutMs = Math.max(250, options.waitTimeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS);
    this.multipartThresholdBytes = Math.max(
      1,
      options.multipartThresholdBytes ?? DEFAULT_MULTIPART_THRESHOLD,
    );
  }

  private headers(contentType?: string): Headers {
    const headers = new Headers({ Authorization: `Bearer ${this.apiKey}` });
    if (contentType) headers.set("Content-Type", contentType);
    return headers;
  }

  private async request<T>(
    path: string,
    init: RequestInit = {},
    expectedJson = true,
  ): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${this.apiKey}`);
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      headers,
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as
        | { error?: { code?: string; message?: string } }
        | null;
      throw new OpenContextError(
        response.status,
        body?.error?.code ?? "HTTP_ERROR",
        body?.error?.message ?? `OpenContext request failed (${response.status})`,
      );
    }
    if (!expectedJson || response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  importUrl(
    url: string,
    options: { detailLevel?: DetailLevel; workspaceId?: string } = {},
  ): Promise<{ id: string }> {
    return this.request("/api/imports/url", {
      method: "POST",
      body: JSON.stringify({ url, ...options }),
    });
  }

  getJob(id: string, signal?: AbortSignal): Promise<JobDetail> {
    return this.request(`/api/jobs/${encodeURIComponent(id)}`, { signal });
  }

  async uploadFile(file: UploadSource, options: UploadFileOptions = {}): Promise<JobSummary> {
    const filename = options.filename ?? file.name ?? "upload.bin";
    const mime = options.mime ?? file.type ?? "application/octet-stream";
    const intent =
      file.size > this.multipartThresholdBytes
        ? await this.startMultipartUpload(filename, file.size, mime, options)
        : await this.startSingleUpload(filename, file.size, mime, options);

    if ("chunkSizeBytes" in intent) {
      const chunkSize = intent.chunkSizeBytes;
      for (let index = 0; index < intent.totalParts; index += 1) {
        const start = index * chunkSize;
        const chunk = file.slice(start, Math.min(file.size, start + chunkSize));
        const partNumber = index + 1;
        const signed = await this.request<{ url: string | null }>(
          `/api/uploads/${encodeURIComponent(intent.uploadId)}/chunks/${partNumber}/sign`,
          { method: "POST", signal: options.signal },
        );
        if (signed.url) {
          const upload = await this.fetchImpl(signed.url, {
            method: "PUT",
            body: chunk,
            signal: options.signal,
          });
          if (!upload.ok) {
            throw new OpenContextError(
              upload.status,
              "UPLOAD_FAILED",
              `Multipart storage upload failed (${upload.status})`,
            );
          }
          await this.request(
            `/api/uploads/${encodeURIComponent(intent.uploadId)}/chunks/${partNumber}/confirm`,
            { method: "POST", signal: options.signal },
          );
        } else {
          await this.request(
            `/api/uploads/${encodeURIComponent(intent.uploadId)}/chunks/${partNumber}`,
            {
              method: "PUT",
              headers: { "Content-Type": "application/octet-stream" },
              body: chunk,
              signal: options.signal,
            },
            false,
          );
        }
      }
    } else {
      await this.uploadTarget(intent, file, options.signal);
    }

    return this.request<JobSummary>(
      `/api/uploads/${encodeURIComponent(intent.uploadId)}/complete`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
    );
  }

  async exportMarkdown(id: string, signal?: AbortSignal): Promise<string> {
    const response = await this.fetchImpl(
      `${this.baseUrl}/api/jobs/${encodeURIComponent(id)}/export?format=markdown`,
      { headers: this.headers(), signal },
    );
    if (!response.ok) {
      throw new OpenContextError(response.status, "EXPORT_FAILED", "Markdown export failed");
    }
    return response.text();
  }

  async exportJson<T = unknown>(id: string, signal?: AbortSignal): Promise<T> {
    const response = await this.fetchImpl(
      `${this.baseUrl}/api/jobs/${encodeURIComponent(id)}/export?format=json`,
      { headers: this.headers(), signal },
    );
    if (!response.ok) {
      throw new OpenContextError(response.status, "EXPORT_FAILED", "JSON export failed");
    }
    return (await response.json()) as T;
  }

  async waitForJob(id: string, options: WaitForJobOptions = {}): Promise<JobDetail> {
    const deadline = Date.now() + (options.timeoutMs ?? this.waitTimeoutMs);
    try {
      return await this.waitOverEvents(id, options.signal, deadline);
    } catch (error) {
      if (options.signal?.aborted) throw error;
      return this.pollForJob(id, options, deadline);
    }
  }

  private async startSingleUpload(
    filename: string,
    sizeBytes: number,
    mime: string,
    options: UploadFileOptions,
  ): Promise<UploadIntentResponse & { uploadId: string }> {
    return this.request("/api/uploads", {
      method: "POST",
      body: JSON.stringify({
        filename,
        sizeBytes,
        mime,
        detailLevel: options.detailLevel ?? "MEDIUM",
        ...(options.workspaceId ? { workspaceId: options.workspaceId } : {}),
      }),
      signal: options.signal,
    });
  }

  private async startMultipartUpload(
    filename: string,
    sizeBytes: number,
    mime: string,
    options: UploadFileOptions,
  ): Promise<{
    uploadId: string;
    chunkSizeBytes: number;
    totalParts: number;
    expiresAt: string;
  }> {
    return this.request("/api/uploads/multipart", {
      method: "POST",
      body: JSON.stringify({
        filename,
        sizeBytes,
        mime,
        detailLevel: options.detailLevel ?? "MEDIUM",
        ...(options.chunkSizeBytes ? { chunkSizeBytes: options.chunkSizeBytes } : {}),
        ...(options.workspaceId ? { workspaceId: options.workspaceId } : {}),
      }),
      signal: options.signal,
    });
  }

  private async uploadTarget(
    intent: UploadIntentResponse & { uploadId: string },
    file: Blob,
    signal?: AbortSignal,
  ): Promise<void> {
    const target = new URL(intent.url, `${this.baseUrl}/`);
    const sameOrigin = target.origin === new URL(this.baseUrl).origin;
    const headers = new Headers(intent.headers);
    if (sameOrigin) headers.set("Authorization", `Bearer ${this.apiKey}`);
    const response = await this.fetchImpl(target, {
      method: intent.method,
      headers,
      body: file,
      signal,
    });
    if (!response.ok) {
      throw new OpenContextError(
        response.status,
        "UPLOAD_FAILED",
        `Media upload failed (${response.status})`,
      );
    }
  }

  private async waitOverEvents(
    id: string,
    signal: AbortSignal | undefined,
    deadline: number,
  ): Promise<JobDetail> {
    const response = await this.fetchImpl(
      `${this.baseUrl}/api/jobs/${encodeURIComponent(id)}/events`,
      {
        headers: new Headers({
          Authorization: `Bearer ${this.apiKey}`,
          Accept: "text/event-stream",
        }),
        signal,
      },
    );
    if (!response.ok || !response.body) {
      throw new OpenContextError(response.status, "SSE_UNAVAILABLE", "SSE stream unavailable");
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (Date.now() < deadline) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let boundary = buffer.indexOf("\n\n");
        while (boundary >= 0) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          const eventLine = frame.split("\n").find((line) => line.startsWith("event:"));
          const dataLine = frame.split("\n").find((line) => line.startsWith("data:"));
          if (eventLine?.slice(6).trim() === "job" && dataLine) {
            const job = JSON.parse(dataLine.slice(5).trim()) as JobDetail;
            if (isTerminalJobStatus(job.status)) return job;
          }
          boundary = buffer.indexOf("\n\n");
        }
      }
      throw new Error("SSE wait timed out");
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  }

  private async pollForJob(
    id: string,
    options: WaitForJobOptions,
    deadline: number,
  ): Promise<JobDetail> {
    const interval = Math.max(100, options.pollIntervalMs ?? this.pollIntervalMs);
    while (Date.now() < deadline) {
      const job = await this.getJob(id, options.signal);
      if (isTerminalJobStatus(job.status)) return job;
      await sleep(interval, options.signal);
    }
    throw new Error(`Timed out waiting for job ${id}`);
  }
}
