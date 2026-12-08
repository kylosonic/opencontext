import { beforeEach, describe, expect, it, vi } from "vitest";
import path from "node:path";

const { authMock } = vi.hoisted(() => ({ authMock: { auth: vi.fn() } }));
vi.mock("@/auth", () => ({ auth: authMock.auth }));

import { POST as multipartInitPost } from "@/app/api/uploads/multipart/route";
import { GET as uploadStatusGet } from "@/app/api/uploads/[id]/status/route";
import { PUT as uploadChunkPut } from "@/app/api/uploads/[id]/chunks/[partNumber]/route";
import { POST as uploadChunkSignPost } from "@/app/api/uploads/[id]/chunks/[partNumber]/sign/route";
import { POST as uploadChunkConfirmPost } from "@/app/api/uploads/[id]/chunks/[partNumber]/confirm/route";
import { POST as uploadCompletePost } from "@/app/api/uploads/[id]/complete/route";
import { DELETE as uploadDelete } from "@/app/api/uploads/[id]/route";
import { GET as jobSourceGet } from "@/app/api/jobs/[id]/source/route";
import { prisma } from "@/server/db/prisma";
import { initialStageStates } from "@/server/jobs";
import { buildSourceStreamResponse } from "@/server/jobs/sourceStream";
import { resetRateLimits } from "@/server/security/rate-limit";
import { LocalDiskStorage, setStorage, storage } from "@/server/storage";
import { completeUpload, createMultipartUploadIntent, storeUploadChunk } from "@/server/uploads";
import { addWorkspaceMember, createWorkspace } from "@/server/workspaces";
import { createUser, resetDatabase, resetStorage } from "./helpers";

function asUser(userId: string): void {
  authMock.auth.mockResolvedValue({ user: { id: userId, name: "Tester" } });
}

function makeFakeMp4(totalBytes: number): Uint8Array {
  const bytes = new Uint8Array(totalBytes);
  bytes.set([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70,
    0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x00, 0x00,
  ]);
  return bytes;
}

function makeFakeWebm(totalBytes: number): Uint8Array {
  const bytes = new Uint8Array(totalBytes);
  bytes.set([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x00, 0x00, 0x00]);
  return bytes;
}

beforeEach(async () => {
  await resetDatabase();
  await resetStorage();
  resetRateLimits();
  authMock.auth.mockReset();
});

describe("resumable chunked uploads and original source downloads", () => {
  it("supports multipart init, chunk 1, status resume check, chunk 2, and completion", async () => {
    const user = await createUser();
    asUser(user.id);

    const chunkSize = 65_536;
    const totalSize = chunkSize + 4_096;
    const payload = makeFakeMp4(totalSize);

    const initRes = await multipartInitPost(
      new Request("http://localhost/api/uploads/multipart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: "walkthrough.mp4",
          sizeBytes: totalSize,
          mime: "video/mp4",
          detailLevel: "MEDIUM",
          chunkSizeBytes: chunkSize,
        }),
      }),
    );
    expect(initRes.status).toBe(201);
    const { uploadId, totalParts } = (await initRes.json()) as {
      uploadId: string;
      totalParts: number;
    };
    expect(totalParts).toBe(2);

    const signRes = await uploadChunkSignPost(
      new Request(`http://localhost/api/uploads/${uploadId}/chunks/1/sign`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: uploadId, partNumber: "1" }) },
    );
    expect(signRes.status).toBe(200);
    expect(await signRes.json()).toEqual({ url: null, expiresInSec: 900 });

    // Upload only part 1 cleanly
    const part1Res = await uploadChunkPut(
      new Request(`http://localhost/api/uploads/${uploadId}/chunks/1`, {
        method: "PUT",
        body: Buffer.from(payload.subarray(0, chunkSize)),
      }),
      { params: Promise.resolve({ id: uploadId, partNumber: "1" }) },
    );
    expect(part1Res.status).toBe(200);

    // Attempting completion early returns 409 UPLOAD_INCOMPLETE
    const earlyComplete = await uploadCompletePost(
      new Request(`http://localhost/api/uploads/${uploadId}/complete`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: uploadId }) },
    );
    expect(earlyComplete.status).toBe(409);

    // Inspect /status to resume from part 2
    const statusRes = await uploadStatusGet(
      new Request(`http://localhost/api/uploads/${uploadId}/status`),
      { params: Promise.resolve({ id: uploadId }) },
    );
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as {
      uploadedParts: Array<{ partNumber: number }>;
      uploadedBytes: number;
    };
    expect(statusBody.uploadedParts.map((p) => p.partNumber)).toEqual([1]);
    expect(statusBody.uploadedBytes).toBe(chunkSize);

    // Upload part 2 and finalize job
    const part2Res = await uploadChunkPut(
      new Request(`http://localhost/api/uploads/${uploadId}/chunks/2`, {
        method: "PUT",
        body: Buffer.from(payload.subarray(chunkSize)),
      }),
      { params: Promise.resolve({ id: uploadId, partNumber: "2" }) },
    );
    expect(part2Res.status).toBe(200);

    const confirmRes = await uploadChunkConfirmPost(
      new Request(`http://localhost/api/uploads/${uploadId}/chunks/2/confirm`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: uploadId, partNumber: "2" }) },
    );
    expect(confirmRes.status).toBe(200);
    expect(await confirmRes.json()).toMatchObject({ partNumber: 2, sizeBytes: 4_096 });

    const completeRes = await uploadCompletePost(
      new Request(`http://localhost/api/uploads/${uploadId}/complete`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: uploadId }) },
    );
    expect(completeRes.status).toBe(201);
    const job = (await completeRes.json()) as { id: string; status: string };
    expect(job.status).toBe("QUEUED");

    const stored = await storage.get(`jobs/${job.id}/source.mp4`);
    expect(stored).toEqual(payload);
  });

  it("cleans up staged chunks when cancelling a multipart upload", async () => {
    const user = await createUser();
    asUser(user.id);

    const initRes = await multipartInitPost(
      new Request("http://localhost/api/uploads/multipart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: "abort.mp4",
          sizeBytes: 70_000,
          mime: "video/mp4",
          detailLevel: "LOW",
          chunkSizeBytes: 65_536,
        }),
      }),
    );
    const { uploadId } = (await initRes.json()) as { uploadId: string };
    await uploadChunkPut(
      new Request(`http://localhost/api/uploads/${uploadId}/chunks/1`, {
        method: "PUT",
        body: Buffer.alloc(65_536, 1),
      }),
      { params: Promise.resolve({ id: uploadId, partNumber: "1" }) },
    );

    const delRes = await uploadDelete(
      new Request(`http://localhost/api/uploads/${uploadId}`, { method: "DELETE" }),
      { params: Promise.resolve({ id: uploadId }) },
    );
    expect(delRes.status).toBe(204);
    expect(await prisma.uploadIntent.findUnique({ where: { id: uploadId } })).toBeNull();
  });

  it("records concurrent chunk updates without losing either part", async () => {
    const user = await createUser();
    asUser(user.id);
    const chunkSize = 65_536;
    const payload = makeFakeMp4(chunkSize * 2);
    const initRes = await multipartInitPost(
      new Request("http://localhost/api/uploads/multipart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: "concurrent.mp4",
          sizeBytes: payload.length,
          mime: "video/mp4",
          chunkSizeBytes: chunkSize,
        }),
      }),
    );
    const { uploadId } = (await initRes.json()) as { uploadId: string };
    await Promise.all(
      [1, 2].map((partNumber) =>
        uploadChunkPut(
          new Request(`http://localhost/api/uploads/${uploadId}/chunks/${partNumber}`, {
            method: "PUT",
            body: Buffer.from(payload.subarray((partNumber - 1) * chunkSize, partNumber * chunkSize)),
          }),
          { params: Promise.resolve({ id: uploadId, partNumber: String(partNumber) }) },
        ),
      ),
    );
    const row = await prisma.uploadIntent.findUniqueOrThrow({ where: { id: uploadId } });
    const parts = JSON.parse(row.uploadedPartsJson ?? "[]") as Array<{ partNumber: number }>;
    expect(parts.map((part) => part.partNumber)).toEqual([1, 2]);
  });

  it("does not call CompleteMultipartUpload again after a transient post-finalize failure", async () => {
    const user = await createUser();
    const chunkSize = 65_536;
    const payload = makeFakeMp4(chunkSize * 2);
    const local = new LocalDiskStorage(path.resolve(process.cwd(), ".test-storage"));
    let completeCalls = 0;
    let failNextHead = true;
    const overrides = {
      completeMultipartUpload: async (
        key: string,
        uploadId: string,
        parts: Array<{ partNumber: number; etag: string }>,
      ) => {
        completeCalls += 1;
        return local.completeMultipartUpload(key, uploadId, parts);
      },
      head: async (key: string) => {
        if (failNextHead) {
          failNextHead = false;
          throw new Error("transient metadata failure");
        }
        return local.head(key);
      },
    };
    const wrapper = new Proxy(local, {
      get(target, property) {
        if (property in overrides) {
          return overrides[property as keyof typeof overrides];
        }
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      },
    }) as LocalDiskStorage;
    setStorage(wrapper);
    try {
      const intent = await createMultipartUploadIntent({
        userId: user.id,
        filename: "retry-complete.mp4",
        sizeBytes: payload.length,
        mime: "video/mp4",
        detailLevel: "MEDIUM",
        chunkSizeBytes: chunkSize,
      });
      if (intent.kind !== "OK") throw new Error("multipart intent failed");
      await storeUploadChunk(
        intent.uploadId,
        user.id,
        1,
        payload.subarray(0, chunkSize),
      );
      await storeUploadChunk(
        intent.uploadId,
        user.id,
        2,
        payload.subarray(chunkSize),
      );

      await expect(completeUpload(intent.uploadId, user.id)).rejects.toThrow(
        "transient metadata failure",
      );
      expect(completeCalls).toBe(1);
      const retried = await completeUpload(intent.uploadId, user.id);
      expect(retried.kind).toBe("OK");
      expect(completeCalls).toBe(1);
    } finally {
      setStorage(local);
    }
  });

  it("accepts a MediaRecorder WebM MIME and EBML payload through multipart upload", async () => {
    const user = await createUser();
    asUser(user.id);
    const chunkSize = 65_536;
    const payload = makeFakeWebm(chunkSize + 1_024);

    const initRes = await multipartInitPost(
      new Request("http://localhost/api/uploads/multipart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: "recording-20261129-141500.webm",
          sizeBytes: payload.length,
          mime: "video/webm;codecs=vp9,opus",
          detailLevel: "MEDIUM",
          chunkSizeBytes: chunkSize,
        }),
      }),
    );
    expect(initRes.status).toBe(201);
    const { uploadId } = (await initRes.json()) as { uploadId: string };

    for (const [index, start] of [0, chunkSize].entries()) {
      const partNumber = String(index + 1);
      const end = Math.min(payload.length, start + chunkSize);
      const partRes = await uploadChunkPut(
        new Request(`http://localhost/api/uploads/${uploadId}/chunks/${partNumber}`, {
          method: "PUT",
          body: Buffer.from(payload.subarray(start, end)),
        }),
        { params: Promise.resolve({ id: uploadId, partNumber }) },
      );
      const partError = partRes.ok ? null : await partRes.clone().json();
      expect(partRes.status, JSON.stringify(partError)).toBe(200);
    }

    const completeRes = await uploadCompletePost(
      new Request(`http://localhost/api/uploads/${uploadId}/complete`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: uploadId }) },
    );
    expect(completeRes.status).toBe(201);
    const job = (await completeRes.json()) as { id: string; status: string };
    expect(job.status).toBe("QUEUED");
    expect(await storage.get(`jobs/${job.id}/source.webm`)).toEqual(payload);
  });

  it("streams original video and image downloads with sanitized attachment headers while enforcing ACL", async () => {
    const owner = await createUser();
    const viewer = await createUser();
    const outsider = await createUser();
    const ws = await createWorkspace(owner.id, "Downloads Team");
    if (ws.kind !== "OK") throw new Error("expected workspace");
    await addWorkspaceMember(ws.workspace.id, owner.id, viewer.email, "VIEWER");

    const job = await prisma.job.create({
      data: {
        userId: owner.id,
        workspaceId: ws.workspace.id,
        displayName: 'sprint/"demo"\\cut',
        status: "COMPLETED",
        sourceExt: "mp4",
        sourceSize: 64,
        stageStates: initialStageStates(),
        completedAt: new Date(),
      },
    });
    const key = `jobs/${job.id}/source.mp4`;
    const bytes = makeFakeMp4(64);
    await storage.put(key, new Blob([Buffer.from(bytes)]).stream(), {
      sizeBytes: 64,
      contentType: "video/mp4",
    });
    await prisma.job.update({ where: { id: job.id }, data: { sourceKey: key } });
    await prisma.media.create({
      data: {
        jobId: job.id,
        kind: "SOURCE",
        key,
        mime: "video/mp4",
        sizeBytes: 64,
        timestampSec: 0,
      },
    });

    // Inline video preview without download=1 stays blocked (direct storage playback only)
    asUser(viewer.id);
    const previewRes = await jobSourceGet(
      new Request(`http://localhost/api/jobs/${job.id}/source`),
      { params: Promise.resolve({ id: job.id }) },
    );
    expect(previewRes.status).toBe(404);

    // With download=1, workspace viewer gets the original bytes + attachment header
    const downloadRes = await jobSourceGet(
      new Request(`http://localhost/api/jobs/${job.id}/source?download=1`),
      { params: Promise.resolve({ id: job.id }) },
    );
    expect(downloadRes.status).toBe(200);
    expect(downloadRes.headers.get("content-type")).toBe("video/mp4");
    expect(downloadRes.headers.get("content-disposition")).toBe(
      'attachment; filename="sprint--demo--cut.mp4"',
    );
    expect(new Uint8Array(await downloadRes.arrayBuffer())).toEqual(bytes);

    const rangeResponse = await buildSourceStreamResponse(
      { key, extension: "mp4", contentType: "video/mp4" },
      { rangeHeader: "bytes=10-19" },
    );
    expect(rangeResponse?.status).toBe(206);
    expect(rangeResponse?.headers.get("accept-ranges")).toBe("bytes");
    expect(rangeResponse?.headers.get("content-range")).toBe("bytes 10-19/64");
    expect(rangeResponse?.headers.get("content-length")).toBe("10");
    expect(new Uint8Array(await rangeResponse!.arrayBuffer())).toEqual(bytes.slice(10, 20));

    const invalidRange = await buildSourceStreamResponse(
      { key, extension: "mp4", contentType: "video/mp4" },
      { rangeHeader: "bytes=80-90" },
    );
    expect(invalidRange?.status).toBe(416);
    expect(invalidRange?.headers.get("content-range")).toBe("bytes */64");

    // Non-member receives 403
    asUser(outsider.id);
    const forbiddenRes = await jobSourceGet(
      new Request(`http://localhost/api/jobs/${job.id}/source?download=1`),
      { params: Promise.resolve({ id: job.id }) },
    );
    expect(forbiddenRes.status).toBe(403);
  });
});
