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
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_RETRY_BASE_DELAY_MS = 250;
const DEFAULT_SSE_READ_TIMEOUT_MS = 30_000;
const TERMINAL_STATUSES = new Set<JobStatus>(["COMPLETED", "PARTIAL", "FAILED"]);
const FATAL_WAIT_STATUSES = new Set([401, 403, 404]);
const FATAL_WAIT_CODES = new Set(["DELETED", "ACCESS_REVOKED", "NOT_FOUND"]);

export interface OpenContextClientOptions {
  baseUrl: string;
  apiKey: string;
  fetch?: typeof globalThis.fetch;
  pollIntervalMs?: number;
  waitTimeoutMs?: number;
  multipartThresholdBytes?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  sseReadTimeoutMs?: number;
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
  readonly retryAfterMs: number | null;

  constructor(status: number, code: string, message: string, retryAfterMs: number | null = null) {
    super(message);
    this.name = "OpenContextError";
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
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

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("Aborted", "AbortError");
}

function isTransientStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

function retryAfterMs(response: Response): number | null {
  const raw = response.headers.get("retry-after")?.trim();
  if (!raw) return null;
  const seconds = Number(raw);
  const millis = Number.isFinite(seconds)
    ? seconds * 1_000
    : Date.parse(raw) - Date.now();
  return Number.isFinite(millis) ? Math.max(0, Math.min(60_000, millis)) : null;
}

async function errorFromResponse(response: Response, fallback: string): Promise<OpenContextError> {
  const body = (await response.json().catch(() => null)) as
    | { error?: { code?: string; message?: string } }
    | null;
  return new OpenContextError(
    response.status,
    body?.error?.code ?? "HTTP_ERROR",
    body?.error?.message ?? `${fallback} (${response.status})`,
    retryAfterMs(response),
  );
}

function isFatalWaitError(error: unknown): boolean {
  return (
    error instanceof OpenContextError &&
    (FATAL_WAIT_STATUSES.has(error.status) || FATAL_WAIT_CODES.has(error.code))
  );
}

/** Thin, zero-HTTP-dependency client backed by the platform fetch implementation. */
export class OpenContextClient {
  readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly pollIntervalMs: number;
  private readonly waitTimeoutMs: number;
  private readonly multipartThresholdBytes: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly sseReadTimeoutMs: number;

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
    this.maxRetries = Math.max(0, options.maxRetries ?? DEFAULT_MAX_RETRIES);
    this.retryBaseDelayMs = Math.max(10, options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS);
    this.sseReadTimeoutMs = Math.max(250, options.sseReadTimeoutMs ?? DEFAULT_SSE_READ_TIMEOUT_MS);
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
    for (let attempt = 0; ; attempt += 1) {
      if (init.signal?.aborted) throw abortReason(init.signal);
      let response: Response;
      try {
        response = await this.fetchImpl(`${this.baseUrl}${path}`, {
          ...init,
          headers,
        });
      } catch (error) {
        if (init.signal?.aborted || attempt >= this.maxRetries) throw error;
        await sleep(
          this.retryBaseDelayMs * 2 ** attempt,
          init.signal ?? undefined,
        );
        continue;
      }
      if (!response.ok) {
        const error = await errorFromResponse(response, "OpenContext request failed");
        if (isTransientStatus(response.status) && attempt < this.maxRetries) {
          const delay = error.retryAfterMs ?? this.retryBaseDelayMs * 2 ** attempt;
          await sleep(delay, init.signal ?? undefined);
          continue;
        }
        throw error;
      }
      if (!expectedJson || response.status === 204) return undefined as T;
      return (await response.json()) as T;
    }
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

  listJobs(
    filters: {
      q?: string;
      status?: "ACTIVE" | "COMPLETED" | "PARTIAL" | "FAILED";
      workspaceId?: string;
      sourceKind?: "video" | "image" | "pdf" | "audio";
    } = {},
    signal?: AbortSignal,
  ): Promise<JobSummary[]> {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) {
      if (value) query.set(key, value);
    }
    const suffix = query.size ? `?${query.toString()}` : "";
    return this.request(`/api/jobs${suffix}`, { signal });
  }

  renameJob(id: string, displayName: string, signal?: AbortSignal): Promise<JobDetail> {
    return this.request(`/api/jobs/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ displayName }),
      signal,
    });
  }

  deleteJob(id: string, signal?: AbortSignal): Promise<void> {
    return this.request(`/api/jobs/${encodeURIComponent(id)}`, {
      method: "DELETE",
      signal,
    }, false);
  }

  retryJob(id: string, signal?: AbortSignal): Promise<JobDetail> {
    return this.request(`/api/jobs/${encodeURIComponent(id)}/retry`, {
      method: "POST",
      signal,
    });
  }

  rerunJob(id: string, detailLevel: DetailLevel, signal?: AbortSignal): Promise<JobDetail> {
    return this.request(`/api/jobs/${encodeURIComponent(id)}/rerun`, {
      method: "POST",
      body: JSON.stringify({ detailLevel }),
      signal,
    });
  }

  getUsage(
    options: { workspaceId?: string; days?: number } = {},
    signal?: AbortSignal,
  ): Promise<unknown> {
    const query = new URLSearchParams();
    if (options.workspaceId) query.set("workspaceId", options.workspaceId);
    if (options.days) query.set("days", String(options.days));
    const suffix = query.size ? `?${query.toString()}` : "";
    return this.request(`/api/usage${suffix}`, { signal });
  }

  searchEvidence(
    query: string,
    options: {
      workspaceId?: string;
      source?: "all" | "transcript" | "ocr" | "visual";
      limit?: number;
      cursor?: string;
    } = {},
    signal?: AbortSignal,
  ): Promise<unknown> {
    const params = new URLSearchParams({ q: query });
    if (options.workspaceId) params.set("workspaceId", options.workspaceId);
    if (options.source) params.set("source", options.source);
    if (options.limit) params.set("limit", String(options.limit));
    if (options.cursor) params.set("cursor", options.cursor);
    return this.request(`/api/search?${params.toString()}`, { signal });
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
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        signal: options.signal,
      },
    );
  }

  async uploadImageSet(
    files: UploadSource[],
    options: Omit<UploadFileOptions, "chunkSizeBytes"> = {},
  ): Promise<JobSummary> {
    if (files.length < 2 || files.length > 10) {
      throw new Error("An image set requires between 2 and 10 files");
    }
    const uploadIds: string[] = [];
    try {
      for (const [index, file] of files.entries()) {
        const filename = index === 0 && options.filename ? options.filename : file.name ?? `image-${index + 1}.bin`;
        const mime = options.mime ?? file.type ?? "application/octet-stream";
        const intent = await this.startSingleUpload(
          filename,
          file.size,
          mime,
          options,
        );
        await this.uploadTarget(intent, file, options.signal);
        uploadIds.push(intent.uploadId);
      }
      return await this.request<JobSummary>("/api/uploads/batch/complete", {
        method: "POST",
        body: JSON.stringify({
          uploadIds,
          detailLevel: options.detailLevel ?? "MEDIUM",
          ...(options.workspaceId ? { workspaceId: options.workspaceId } : {}),
        }),
        signal: options.signal,
      });
    } catch (error) {
      await Promise.allSettled(
        uploadIds.map((uploadId) => this.cancelUpload(uploadId)),
      );
      throw error;
    }
  }

  cancelUpload(id: string, signal?: AbortSignal): Promise<void> {
    return this.request(`/api/uploads/${encodeURIComponent(id)}`, {
      method: "DELETE",
      signal,
    }, false);
  }

  async exportMarkdown(id: string, signal?: AbortSignal): Promise<string> {
    const response = await this.fetchImpl(
      `${this.baseUrl}/api/jobs/${encodeURIComponent(id)}/export?format=markdown`,
      { headers: this.headers(), signal },
    );
    if (!response.ok) {
      throw await errorFromResponse(response, "Markdown export failed");
    }
    return response.text();
  }

  async exportJson<T = unknown>(id: string, signal?: AbortSignal): Promise<T> {
    const response = await this.fetchImpl(
      `${this.baseUrl}/api/jobs/${encodeURIComponent(id)}/export?format=json`,
      { headers: this.headers(), signal },
    );
    if (!response.ok) {
      throw await errorFromResponse(response, "JSON export failed");
    }
    return (await response.json()) as T;
  }

  async waitForJob(id: string, options: WaitForJobOptions = {}): Promise<JobDetail> {
    const deadline = Date.now() + (options.timeoutMs ?? this.waitTimeoutMs);
    try {
      return await this.waitOverEvents(id, options.signal, deadline);
    } catch (error) {
      if (options.signal?.aborted || isFatalWaitError(error)) throw error;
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
    const controller = new AbortController();
    const relayAbort = () => controller.abort(signal ? abortReason(signal) : undefined);
    if (signal?.aborted) relayAbort();
    signal?.addEventListener("abort", relayAbort, { once: true });
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    try {
      const response = await this.fetchImpl(
        `${this.baseUrl}/api/jobs/${encodeURIComponent(id)}/events`,
        {
          headers: new Headers({
            Authorization: `Bearer ${this.apiKey}`,
            Accept: "text/event-stream",
          }),
          signal: controller.signal,
        },
      );
      if (!response.ok) {
        const error = await errorFromResponse(response, "SSE stream unavailable");
        if (FATAL_WAIT_STATUSES.has(response.status)) throw error;
        throw new OpenContextError(response.status, "SSE_UNAVAILABLE", error.message);
      }
      if (!response.body) {
        throw new OpenContextError(response.status, "SSE_UNAVAILABLE", "SSE stream unavailable");
      }
      reader = response.body.getReader();
      return await this.consumeJobEvents(reader, deadline, controller);
    } finally {
      signal?.removeEventListener("abort", relayAbort);
      await reader?.cancel().catch(() => undefined);
    }
  }

  private async consumeJobEvents(
    reader: ReadableStreamDefaultReader<Uint8Array>,
    deadline: number,
    controller: AbortController,
  ): Promise<JobDetail> {
    const decoder = new TextDecoder();
    let buffer = "";
    while (Date.now() < deadline) {
      const readTimeout = Math.max(1, Math.min(this.sseReadTimeoutMs, deadline - Date.now()));
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          const error = new Error("SSE read timed out");
          controller.abort(error);
          reject(error);
        }, readTimeout);
      });
      let result: ReadableStreamReadResult<Uint8Array>;
      try {
        result = await Promise.race([reader.read(), timedOut]);
      } finally {
        if (timer) clearTimeout(timer);
      }
      if (result.done) break;
      buffer += decoder.decode(result.value, { stream: true });
      buffer = buffer.replace(/\r\n/g, "\n");
      let boundary = buffer.indexOf("\n\n");
      while (boundary >= 0) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const lines = frame.split("\n");
        const event = lines
          .filter((line) => line.startsWith("event:"))
          .map((line) => line.slice(6).trim())
          .at(-1);
        const data = lines
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (event === "deleted") {
          throw new OpenContextError(404, "DELETED", "Job was deleted", null);
        }
        if (event === "access-revoked") {
          throw new OpenContextError(403, "ACCESS_REVOKED", "Job access was revoked", null);
        }
        if (event === "job" && data) {
          const job = JSON.parse(data) as JobDetail;
          if (isTerminalJobStatus(job.status)) return job;
        }
        boundary = buffer.indexOf("\n\n");
      }
    }
    throw new Error("SSE wait timed out");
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
