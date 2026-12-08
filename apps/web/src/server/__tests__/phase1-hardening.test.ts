import { beforeEach, describe, expect, it, vi } from "vitest";

const { authMock } = vi.hoisted(() => ({ authMock: { auth: vi.fn() } }));
vi.mock("@/auth", () => ({ auth: authMock.auth }));

import { PATCH as patchJob } from "@/app/api/jobs/[id]/route";
import { GET as searchGet } from "@/app/api/search/route";
import { exportJobToGithub } from "@/server/connectors/export";
import { prisma } from "@/server/db/prisma";
import {
  getJob,
  initialStageStates,
  listJobs,
  renameJob,
} from "@/server/jobs";
import { searchEvidence } from "@/server/jobs/searchEvidence";
import { createApiKey } from "@/server/security/api-keys";
import { resetRateLimits } from "@/server/security/rate-limit";
import {
  addWorkspaceMember,
  createWorkspace,
  createWorkspaceCustomRole,
  removeWorkspaceMember,
  updateWorkspaceMemberRole,
} from "@/server/workspaces";
import { createUser, resetDatabase } from "./helpers";

async function completedWorkspaceJob(
  userId: string,
  workspaceId: string,
  displayName: string,
) {
  return prisma.job.create({
    data: {
      userId,
      workspaceId,
      displayName,
      status: "COMPLETED",
      stageStates: initialStageStates(),
      completedAt: new Date(),
    },
  });
}

beforeEach(async () => {
  authMock.auth.mockReset();
  await resetDatabase();
  await resetRateLimits();
});

describe("API-key workspace boundaries", () => {
  it("rejects a cross-workspace rename before the display name mutation", async () => {
    const owner = await createUser();
    const workspaceA = await createWorkspace(owner.id, "Key Scope");
    const workspaceB = await createWorkspace(owner.id, "Other Scope");
    if (workspaceA.kind !== "OK" || workspaceB.kind !== "OK") {
      throw new Error("workspace setup failed");
    }
    const key = await createApiKey(owner.id, workspaceA.workspace.id, {
      name: "Read and write key",
      scopes: ["jobs:write"],
    });
    if (key.kind !== "OK") throw new Error("key setup failed");
    const job = await completedWorkspaceJob(
      owner.id,
      workspaceB.workspace.id,
      "Original name",
    );

    const response = await patchJob(
      new Request(`http://test.local/api/jobs/${job.id}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${key.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ displayName: "Escaped tenant" }),
      }),
      { params: Promise.resolve({ id: job.id }) },
    );
    expect(response.status).toBe(403);
    expect(
      (await prisma.job.findUniqueOrThrow({ where: { id: job.id } })).displayName,
    ).toBe("Original name");
  });

  it("forces API-key search into its own workspace", async () => {
    const owner = await createUser();
    const personal = await createWorkspace(owner.id, "Personal Key Scope");
    const team = await createWorkspace(owner.id, "Team Key Scope");
    if (personal.kind !== "OK" || team.kind !== "OK") throw new Error("setup failed");
    const teamJob = await completedWorkspaceJob(
      owner.id,
      team.workspace.id,
      "tenant private result",
    );
    await prisma.transcriptSegment.create({
      data: {
        jobId: teamJob.id,
        start: 0,
        end: 1,
        text: "tenant private result",
      },
    });
    const personalKey = await createApiKey(owner.id, null, {
      name: "Personal reader",
      scopes: ["jobs:read"],
    });
    if (personalKey.kind !== "OK") throw new Error("key setup failed");

    const response = await searchGet(
      new Request(
        `http://test.local/api/search?q=tenant&workspaceId=${team.workspace.id}`,
        { headers: { Authorization: `Bearer ${personalKey.token}` } },
      ),
    );
    expect(response.status).toBe(403);
  });
});

describe("former-member and downgraded-role access", () => {
  it("removes read, list, search, and connector access immediately", async () => {
    const owner = await createUser();
    const creator = await createUser();
    const workspace = await createWorkspace(owner.id, "Deprovisioned Team");
    if (workspace.kind !== "OK") throw new Error("workspace setup failed");
    await addWorkspaceMember(
      workspace.workspace.id,
      owner.id,
      creator.email,
      "MEMBER",
    );
    const job = await completedWorkspaceJob(
      creator.id,
      workspace.workspace.id,
      "Creator-owned team result",
    );
    await prisma.transcriptSegment.create({
      data: {
        jobId: job.id,
        start: 0,
        end: 1,
        text: "creator-owned evidence token",
      },
    });

    expect((await getJob(job.id, creator.id)).kind).toBe("OK");
    expect(await removeWorkspaceMember(workspace.workspace.id, owner.id, creator.id)).toEqual({
      kind: "OK",
    });

    expect(await getJob(job.id, creator.id)).toEqual({ kind: "FORBIDDEN" });
    expect(await listJobs(creator.id)).toEqual([]);
    const search = await searchEvidence(creator.id, {
      q: "creator-owned",
      source: "all",
      limit: 20,
    });
    expect(search).toEqual({ kind: "OK", hits: [], nextCursor: null });
    expect(
      await exportJobToGithub(
        job.id,
        creator.id,
        { action: "prefill" },
        vi.fn() as unknown as typeof fetch,
      ),
    ).toEqual({ kind: "FORBIDDEN" });
  });

  it("keeps a downgraded creator read-only and blocks connector export", async () => {
    const owner = await createUser();
    const creator = await createUser();
    const workspace = await createWorkspace(owner.id, "Downgrade Team");
    if (workspace.kind !== "OK") throw new Error("workspace setup failed");
    await addWorkspaceMember(
      workspace.workspace.id,
      owner.id,
      creator.email,
      "MEMBER",
    );
    const job = await completedWorkspaceJob(
      creator.id,
      workspace.workspace.id,
      "Downgraded result",
    );
    expect(
      await updateWorkspaceMemberRole(
        workspace.workspace.id,
        owner.id,
        creator.id,
        "VIEWER",
      ),
    ).toMatchObject({ kind: "OK" });

    const access = await getJob(job.id, creator.id);
    expect(access).toMatchObject({ kind: "OK", canManage: false });
    expect(await renameJob(job.id, creator.id, "Should not change")).toEqual({
      kind: "FORBIDDEN",
    });
    expect(
      await exportJobToGithub(
        job.id,
        creator.id,
        { action: "prefill" },
        vi.fn() as unknown as typeof fetch,
      ),
    ).toEqual({ kind: "FORBIDDEN" });
  });
});

describe("delegated-role escalation barriers", () => {
  it("blocks self-promotion and granting permissions the actor does not hold", async () => {
    const owner = await createUser();
    const delegate = await createUser();
    const workspace = await createWorkspace(owner.id, "Delegation Team");
    if (workspace.kind !== "OK") throw new Error("workspace setup failed");
    await addWorkspaceMember(
      workspace.workspace.id,
      owner.id,
      delegate.email,
      "VIEWER",
    );
    const role = await createWorkspaceCustomRole(workspace.workspace.id, owner.id, {
      name: "Member operator",
      permissions: ["members:manage", "roles:manage", "usage:view"],
    });
    if (role.kind !== "OK") throw new Error("custom role setup failed");
    await updateWorkspaceMemberRole(
      workspace.workspace.id,
      owner.id,
      delegate.id,
      "VIEWER",
      role.role.id,
    );

    expect(
      await updateWorkspaceMemberRole(
        workspace.workspace.id,
        delegate.id,
        delegate.id,
        "ADMIN",
      ),
    ).toEqual({ kind: "FORBIDDEN" });
    expect(
      await createWorkspaceCustomRole(workspace.workspace.id, delegate.id, {
        name: "Illegal delete role",
        permissions: ["jobs:delete"],
      }),
    ).toEqual({ kind: "FORBIDDEN" });
  });
});
