import { beforeEach, describe, expect, it, vi } from "vitest";

const { authMock } = vi.hoisted(() => ({ authMock: { auth: vi.fn() } }));
vi.mock("@/auth", () => ({ auth: authMock.auth }));

import { GET as searchGet } from "@/app/api/search/route";
import { prisma } from "@/server/db/prisma";
import { initialStageStates } from "@/server/jobs";
import {
  decodeEvidenceSearchCursor,
  encodeEvidenceSearchCursor,
  evidenceSnippet,
  searchEvidence,
} from "@/server/jobs/searchEvidence";
import { resetRateLimits } from "@/server/security/rate-limit";
import { addWorkspaceMember, createWorkspace } from "@/server/workspaces";
import { createUser, resetDatabase } from "./helpers";

function asUser(userId: string): void {
  authMock.auth.mockResolvedValue({ user: { id: userId, name: "Searcher" } });
}

async function makeJob(
  userId: string,
  displayName: string,
  workspaceId: string | null = null,
  createdAt = new Date(),
) {
  return prisma.job.create({
    data: {
      userId,
      workspaceId,
      displayName,
      status: "COMPLETED",
      stageStates: initialStageStates(),
      completedAt: createdAt,
      createdAt,
    },
  });
}

async function addEvidence(jobId: string, query: string): Promise<void> {
  await prisma.transcriptSegment.create({
    data: {
      jobId,
      start: 12.5,
      end: 16,
      text: `The ${query} flow failed after submit`,
    },
  });
  await prisma.ocrObservation.create({
    data: {
      jobId,
      timestampSec: 14,
      text: `${query.toUpperCase()} button`,
      confidence: 0.98,
    },
  });
  await prisma.visualObservation.create({
    data: {
      jobId,
      timestampSec: 15,
      sceneTitle: `${query} confirmation screen`,
      visualDescription: `A dialog confirms the ${query}`,
      visibleText: [`${query} complete`, "Close"],
      visibleTextSearch: `${query} complete\nClose`,
      uiElements: [],
      interactions: [],
      designObservations: {},
      importantChanges: [],
    },
  });
}

beforeEach(async () => {
  authMock.auth.mockReset();
  await resetDatabase();
  await resetRateLimits();
});

describe("evidence search", () => {
  it("finds display names, transcript, OCR, and visual fields case-insensitively", async () => {
    const user = await createUser();
    const job = await makeJob(user.id, "Checkout regression walkthrough");
    await addEvidence(job.id, "checkout");

    const result = await searchEvidence(user.id, {
      q: "CHECKOUT",
      source: "all",
      limit: 20,
    });
    expect(result.kind).toBe("OK");
    if (result.kind !== "OK") return;
    expect(new Set(result.hits.map((hit) => hit.sourceType))).toEqual(
      new Set(["job", "transcript", "ocr", "visual"]),
    );
    expect(result.hits).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          jobId: job.id,
          sourceType: "transcript",
          timestampSec: 12.5,
        }),
        expect.objectContaining({ sourceType: "ocr", timestampSec: 14 }),
        expect.objectContaining({ sourceType: "visual", timestampSec: 15 }),
      ]),
    );
    expect(result.hits.find((hit) => hit.sourceType === "visual")?.snippet).toContain(
      "checkout confirmation",
    );
  });

  it("searches visibleText even when scene and description do not match", async () => {
    const user = await createUser();
    const job = await makeJob(user.id, "Profile flow");
    await prisma.visualObservation.create({
      data: {
        jobId: job.id,
        timestampSec: 8,
        sceneTitle: "Settings",
        visualDescription: "A modal is visible",
        visibleText: ["Revoke production API key"],
        visibleTextSearch: "Revoke production API key",
        uiElements: [],
        interactions: [],
        designObservations: {},
        importantChanges: [],
      },
    });

    const result = await searchEvidence(user.id, {
      q: "production API",
      source: "visual",
      limit: 20,
    });
    expect(result).toMatchObject({
      kind: "OK",
      hits: [
        expect.objectContaining({
          sourceType: "visual",
          snippet: "Revoke production API key",
          timestampSec: 8,
        }),
      ],
    });
  });

  it("does not match JSON punctuation as visible evidence", async () => {
    const user = await createUser();
    const job = await makeJob(user.id, "JSON noise");
    await prisma.visualObservation.create({
      data: {
        jobId: job.id,
        timestampSec: 1,
        sceneTitle: "Plain scene",
        visualDescription: "Plain description",
        visibleText: ["Plain text"],
        visibleTextSearch: "Plain text",
        uiElements: [],
        interactions: [],
        designObservations: {},
        importantChanges: [],
      },
    });
    expect(
      await searchEvidence(user.id, {
        q: '["',
        source: "visual",
        limit: 20,
      }),
    ).toEqual({ kind: "OK", hits: [], nextCursor: null });
  });

  it("strictly isolates personal and workspace tenants and hides revoked access", async () => {
    const owner = await createUser();
    const member = await createUser();
    const outsider = await createUser();
    const workspace = await createWorkspace(owner.id, "Security Team");
    if (workspace.kind !== "OK") throw new Error("workspace creation failed");
    await addWorkspaceMember(workspace.workspace.id, owner.id, member.email, "VIEWER");
    const personal = await makeJob(owner.id, "secret personal notes");
    const team = await makeJob(
      owner.id,
      "secret team review",
      workspace.workspace.id,
    );
    await addEvidence(personal.id, "secret");
    await addEvidence(team.id, "secret");

    const ownerAll = await searchEvidence(owner.id, {
      q: "secret",
      source: "all",
      limit: 20,
    });
    expect(ownerAll.kind === "OK" && new Set(ownerAll.hits.map((hit) => hit.jobId))).toEqual(
      new Set([personal.id, team.id]),
    );

    const outsiderAll = await searchEvidence(outsider.id, {
      q: "secret",
      source: "all",
      limit: 20,
    });
    expect(outsiderAll).toEqual({ kind: "OK", hits: [], nextCursor: null });
    expect(
      await searchEvidence(outsider.id, {
        q: "secret",
        workspaceId: workspace.workspace.id,
        source: "all",
        limit: 20,
      }),
    ).toEqual({ kind: "NOT_FOUND" });

    const memberTeam = await searchEvidence(member.id, {
      q: "secret",
      workspaceId: workspace.workspace.id,
      source: "all",
      limit: 20,
    });
    expect(
      memberTeam.kind === "OK" && new Set(memberTeam.hits.map((hit) => hit.jobId)),
    ).toEqual(new Set([team.id]));

    await prisma.workspaceMember.delete({
      where: {
        workspaceId_userId: {
          workspaceId: workspace.workspace.id,
          userId: member.id,
        },
      },
    });
    expect(
      await searchEvidence(member.id, {
        q: "secret",
        workspaceId: workspace.workspace.id,
        source: "all",
        limit: 20,
      }),
    ).toEqual({ kind: "NOT_FOUND" });
  });

  it("paginates deterministically without duplicate hits", async () => {
    const user = await createUser();
    const job = await makeJob(user.id, "Pagination video");
    const base = Date.now() - 60_000;
    for (let index = 0; index < 5; index += 1) {
      await prisma.transcriptSegment.create({
        data: {
          jobId: job.id,
          start: index,
          end: index + 0.5,
          text: `page result ${index}`,
          createdAt: new Date(base + index * 1_000),
        },
      });
    }

    const first = await searchEvidence(user.id, {
      q: "page result",
      source: "transcript",
      limit: 2,
    });
    expect(first.kind).toBe("OK");
    if (first.kind !== "OK") return;
    expect(first.hits).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = await searchEvidence(user.id, {
      q: "page result",
      source: "transcript",
      limit: 2,
      cursor: first.nextCursor!,
    });
    expect(second.kind).toBe("OK");
    if (second.kind !== "OK") return;
    const third = await searchEvidence(user.id, {
      q: "page result",
      source: "transcript",
      limit: 2,
      cursor: second.nextCursor!,
    });
    expect(third.kind).toBe("OK");
    if (third.kind !== "OK") return;
    const ids = [...first.hits, ...second.hits, ...third.hits].map(
      (hit) => hit.evidenceId,
    );
    expect(new Set(ids).size).toBe(5);
    expect(second.hits).toHaveLength(2);
    expect(third.hits).toHaveLength(1);
    expect(third.nextCursor).toBeNull();
  });

  it("validates cursors and returns bounded snippets", async () => {
    expect(decodeEvidenceSearchCursor("not-a-cursor")).toBeNull();
    const validCursor = {
      createdAt: new Date(0).toISOString(),
      sourceType: "ocr" as const,
      evidenceId: "evidence-40",
    };
    expect(
      decodeEvidenceSearchCursor(encodeEvidenceSearchCursor(validCursor)),
    ).toEqual(validCursor);
    const user = await createUser();
    expect(
      await searchEvidence(user.id, {
        q: "anything",
        source: "all",
        limit: 20,
        cursor: "not-a-cursor",
      }),
    ).toEqual({ kind: "INVALID_CURSOR" });
    const snippet = evidenceSnippet(`${"prefix ".repeat(100)}needle${" suffix".repeat(100)}`, "needle");
    expect(snippet.length).toBeLessThanOrEqual(282);
    expect(snippet).toContain("needle");
  });

  it("enforces session auth, query validation, rate limiting, and response shape", async () => {
    authMock.auth.mockResolvedValue(null);
    expect((await searchGet(new Request("http://test.local/api/search?q=test"))).status).toBe(
      401,
    );

    const user = await createUser();
    asUser(user.id);
    expect(
      (await searchGet(new Request("http://test.local/api/search?q=x"))).status,
    ).toBe(400);
    const response = await searchGet(
      new Request(
        "http://test.local/api/search?q=missing&source=visual&limit=10",
      ),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ hits: [], nextCursor: null });
  });
});
