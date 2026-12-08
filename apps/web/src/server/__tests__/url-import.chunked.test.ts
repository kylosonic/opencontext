import { createServer } from "node:http";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/imports/ssrf", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/imports/ssrf")>();
  return {
    ...actual,
    resolvePublicHost: vi.fn(async () => ({ address: "127.0.0.1", family: 4 as const })),
  };
});

import { prisma } from "@/server/db/prisma";
import { importRemoteUrl } from "@/server/imports/remote";
import { storage } from "@/server/storage";
import { createUser, resetDatabase, resetStorage } from "./helpers";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

beforeEach(async () => {
  await resetDatabase();
  await resetStorage();
});

describe("chunked URL imports", () => {
  it("downloads a response without Content-Length and derives its final size", async () => {
    const server = createServer((_request, response) => {
      response.writeHead(200, { "Content-Type": "image/png" });
      response.write(TINY_PNG.subarray(0, 8));
      setTimeout(() => {
        response.write(TINY_PNG.subarray(8, 32));
        response.end(TINY_PNG.subarray(32));
      }, 5);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("server did not bind");
      const user = await createUser();
      const result = await importRemoteUrl({
        userId: user.id,
        url: `http://media.example:${address.port}/chunked.png`,
        detailLevel: "MEDIUM",
      });
      const job = await prisma.job.findUniqueOrThrow({ where: { id: result.jobId } });
      expect(job.sourceSize).toBe(TINY_PNG.length);
      expect(job.sourceExt).toBe("png");
      expect(await storage.get(job.sourceKey!)).toEqual(new Uint8Array(TINY_PNG));
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
});
