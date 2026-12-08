import { beforeEach, describe, expect, it, vi } from "vitest";

const { authMock } = vi.hoisted(() => ({ authMock: { auth: vi.fn() } }));
vi.mock("@/auth", () => ({ auth: authMock.auth }));

import { GET as connectorsGet } from "@/app/api/workspaces/[id]/connectors/route";
import { PUT as connectorPut } from "@/app/api/workspaces/[id]/connectors/[provider]/route";
import { POST as githubExportPost } from "@/app/api/jobs/[id]/connectors/github/route";
import { prisma } from "@/server/db/prisma";
import { initialStageStates } from "@/server/jobs";
import {
  deleteWorkspaceConnector,
  listWorkspaceConnectors,
  upsertWorkspaceConnector,
  workspaceConnectorWithSecret,
} from "@/server/connectors/config";
import {
  decryptConnectorSecret,
  encryptConnectorSecret,
} from "@/server/connectors/encryption";
import {
  exportJobToGithub,
  exportJobToLinear,
} from "@/server/connectors/export";
import { githubPrefillUrl, type ConnectorFetch } from "@/server/connectors/providers";
import { resetRateLimits } from "@/server/security/rate-limit";
import { addWorkspaceMember, createWorkspace } from "@/server/workspaces";
import { createUser, resetDatabase } from "./helpers";

const GITHUB_TOKEN = "github_pat_123456789012345678901234";
const LINEAR_TOKEN = "lin_api_123456789012345678901234";
const LINEAR_TEAM_ID = "123e4567-e89b-12d3-a456-426614174000";

function asUser(userId: string): void {
  authMock.auth.mockResolvedValue({ user: { id: userId, name: "Connector User" } });
}

function routeContext(id: string, provider = "github") {
  return { params: Promise.resolve({ id, provider }) };
}

async function setupTeamJob() {
  const owner = await createUser();
  const member = await createUser();
  const outsider = await createUser();
  const workspace = await createWorkspace(owner.id, "Connector Team");
  if (workspace.kind !== "OK") throw new Error("workspace creation failed");
  await addWorkspaceMember(workspace.workspace.id, owner.id, member.email, "VIEWER");
  const job = await prisma.job.create({
    data: {
      userId: owner.id,
      workspaceId: workspace.workspace.id,
      displayName: "Checkout failure walkthrough.mp4",
      status: "COMPLETED",
      detailLevel: "HIGH",
      stageStates: initialStageStates(),
      completedAt: new Date(),
    },
  });
  await prisma.processingResult.create({
    data: {
      jobId: job.id,
      markdown: "# Checkout failure\n\nThe Save button did not respond.",
      json: {
        formatVersion: 2,
        evidenceVersion: 1,
        evidence: [
          {
            id: 1,
            kind: "OCR",
            timestampSec: 3.5,
            certainty: "OBSERVED",
            text: "Save button disabled",
            source: { collection: "ocr", index: 0 },
          },
          {
            id: 2,
            kind: "TRANSCRIPT",
            timestampSec: 8,
            certainty: "INFERRED",
            text: "The checkout request never leaves the page",
            source: { collection: "transcript", index: 0 },
          },
        ],
      },
    },
  });
  return { owner, member, outsider, workspaceId: workspace.workspace.id, job };
}

function jsonFetch(
  status: number,
  body: unknown,
): ConnectorFetch & ReturnType<typeof vi.fn> {
  return vi.fn(async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  ) as unknown as ConnectorFetch & ReturnType<typeof vi.fn>;
}

beforeEach(async () => {
  authMock.auth.mockReset();
  await resetDatabase();
  await resetRateLimits();
});

describe("connector credential storage", () => {
  it("round-trips AES-256-GCM credentials and rejects tampering", () => {
    const encrypted = encryptConnectorSecret(GITHUB_TOKEN);
    expect(encrypted).not.toContain(GITHUB_TOKEN);
    expect(decryptConnectorSecret(encrypted)).toBe(GITHUB_TOKEN);
    const parts = encrypted.split(".");
    parts[2] = `${parts[2]![0] === "A" ? "B" : "A"}${parts[2]!.slice(1)}`;
    expect(() => decryptConnectorSecret(parts.join("."))).toThrow();
  });

  it("stores only encrypted tokens and never returns them in summaries", async () => {
    const { owner, workspaceId } = await setupTeamJob();
    const saved = await upsertWorkspaceConnector(workspaceId, owner.id, {
      provider: "GITHUB",
      repo: "acme/checkout",
      token: GITHUB_TOKEN,
    });
    expect(saved.kind).toBe("OK");
    const row = await prisma.workspaceConnector.findFirstOrThrow({
      where: { workspaceId, provider: "GITHUB" },
    });
    expect(row.secretEncrypted).not.toContain(GITHUB_TOKEN);
    expect(decryptConnectorSecret(row.secretEncrypted)).toBe(GITHUB_TOKEN);
    expect(row.secretPrefix).toBe(GITHUB_TOKEN.slice(0, 8));

    const listed = await listWorkspaceConnectors(workspaceId, owner.id);
    expect(listed.kind).toBe("OK");
    const serialized = JSON.stringify(listed);
    expect(serialized).not.toContain(GITHUB_TOKEN);
    expect(serialized).toContain("acme/checkout");
  });

  it("enforces connectors:manage and tenant boundaries", async () => {
    const { owner, member, outsider, workspaceId } = await setupTeamJob();
    expect(
      (await upsertWorkspaceConnector(workspaceId, member.id, {
        provider: "GITHUB",
        repo: "acme/checkout",
        token: GITHUB_TOKEN,
      })).kind,
    ).toBe("FORBIDDEN");
    expect((await listWorkspaceConnectors(workspaceId, outsider.id)).kind).toBe(
      "NOT_FOUND",
    );
    expect(
      (await upsertWorkspaceConnector(workspaceId, owner.id, {
        provider: "GITHUB",
        repo: "acme/checkout",
        token: GITHUB_TOKEN,
      })).kind,
    ).toBe("OK");
    expect(
      (await deleteWorkspaceConnector(workspaceId, owner.id, "GITHUB")).kind,
    ).toBe("OK");
    expect(
      (await workspaceConnectorWithSecret(workspaceId, "GITHUB")).kind,
    ).toBe("NOT_CONFIGURED");
  });
});

describe("GitHub connector exports", () => {
  it("creates an issue with the configured repo and evidence-linked brief", async () => {
    const { owner, job, workspaceId } = await setupTeamJob();
    await upsertWorkspaceConnector(workspaceId, owner.id, {
      provider: "GITHUB",
      repo: "acme/checkout",
      token: GITHUB_TOKEN,
    });
    const fetchMock = jsonFetch(201, {
      id: 42,
      number: 42,
      html_url: "https://github.com/acme/checkout/issues/42",
    });

    const result = await exportJobToGithub(
      job.id,
      owner.id,
      { action: "create_issue" },
      fetchMock,
    );
    expect(result).toEqual({
      kind: "OK",
      result: {
        kind: "created",
        provider: "GITHUB",
        url: "https://github.com/acme/checkout/issues/42",
        externalId: "42",
      },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.github.com/repos/acme/checkout/issues");
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${GITHUB_TOKEN}`,
    );
    const body = JSON.parse(String(init?.body)) as { title: string; body: string };
    expect(body.title).toContain("Checkout failure walkthrough");
    expect(body.body).toContain("E1");
    expect(body.body).toContain("Save button disabled");
    expect(body.body).toContain("00:03");
  });

  it("prefills an issue without calling GitHub and supports PR comments", async () => {
    const { owner, job, workspaceId } = await setupTeamJob();
    await upsertWorkspaceConnector(workspaceId, owner.id, {
      provider: "GITHUB",
      repo: "acme/checkout",
      token: GITHUB_TOKEN,
    });
    const noNetwork = vi.fn() as unknown as ConnectorFetch;
    const prefill = await exportJobToGithub(
      job.id,
      owner.id,
      { action: "prefill" },
      noNetwork,
    );
    expect(prefill).toMatchObject({ kind: "OK", result: { kind: "prefill" } });
    expect(noNetwork).not.toHaveBeenCalled();
    if (prefill.kind === "OK" && prefill.result.kind === "prefill") {
      expect(prefill.result.url).toContain("github.com/acme/checkout/issues/new");
      expect(prefill.result.brief).toContain("Evidence-linked findings");
    }

    const commentFetch = jsonFetch(201, {
      id: 99,
      html_url: "https://github.com/acme/checkout/pull/7#issuecomment-99",
    });
    const comment = await exportJobToGithub(
      job.id,
      owner.id,
      { action: "comment_pull_request", pullRequestNumber: 7 },
      commentFetch,
    );
    expect(comment.kind).toBe("OK");
    expect(commentFetch.mock.calls[0]![0]).toBe(
      "https://api.github.com/repos/acme/checkout/issues/7/comments",
    );
  });

  it("rejects unauthorized and cross-tenant job exports without leaking tokens", async () => {
    const { owner, outsider, job, workspaceId } = await setupTeamJob();
    await upsertWorkspaceConnector(workspaceId, owner.id, {
      provider: "GITHUB",
      repo: "acme/checkout",
      token: GITHUB_TOKEN,
    });
    expect(
      await exportJobToGithub(
        job.id,
        outsider.id,
        { action: "create_issue" },
        vi.fn() as unknown as ConnectorFetch,
      ),
    ).toEqual({ kind: "FORBIDDEN" });

    const deniedFetch = jsonFetch(401, { message: "Bad credentials" });
    const denied = await exportJobToGithub(
      job.id,
      owner.id,
      { action: "create_issue" },
      deniedFetch,
    );
    expect(denied).toEqual({
      kind: "PROVIDER_ERROR",
      message:
        "GITHUB returned HTTP 401; verify the workspace connector credentials and permissions.",
    });
    expect(JSON.stringify(denied)).not.toContain(GITHUB_TOKEN);
  });

  it("returns a null prefill URL when the brief exceeds browser URL limits", () => {
    expect(
      githubPrefillUrl(
        { repo: "acme/checkout" },
        "Title",
        "x".repeat(10_000),
      ),
    ).toBeNull();
  });

  it("aborts oversized provider responses before buffering them as JSON", async () => {
    const { owner, job, workspaceId } = await setupTeamJob();
    await upsertWorkspaceConnector(workspaceId, owner.id, {
      provider: "GITHUB",
      repo: "acme/checkout",
      token: GITHUB_TOKEN,
    });
    const oversized = new Blob([new Uint8Array(300 * 1024)]).stream();
    const fetchMock = vi.fn(async () => new Response(oversized, { status: 201 }));
    const result = await exportJobToGithub(
      job.id,
      owner.id,
      { action: "create_issue" },
      fetchMock as unknown as ConnectorFetch,
    );
    expect(result).toMatchObject({ kind: "PROVIDER_ERROR" });
  });
});

describe("Linear connector exports", () => {
  it("creates an issue through the GraphQL API", async () => {
    const { owner, job, workspaceId } = await setupTeamJob();
    await upsertWorkspaceConnector(workspaceId, owner.id, {
      provider: "LINEAR",
      teamId: LINEAR_TEAM_ID,
      token: LINEAR_TOKEN,
    });
    const fetchMock = jsonFetch(200, {
      data: {
        issueCreate: {
          success: true,
          issue: {
            id: "issue-uuid",
            identifier: "ENG-123",
            url: "https://linear.app/acme/issue/ENG-123",
          },
        },
      },
    });
    const result = await exportJobToLinear(job.id, owner.id, fetchMock);
    expect(result).toEqual({
      kind: "OK",
      result: {
        kind: "created",
        provider: "LINEAR",
        url: "https://linear.app/acme/issue/ENG-123",
        externalId: "ENG-123",
      },
    });
    const [, init] = fetchMock.mock.calls[0]!;
    expect((init?.headers as Record<string, string>).Authorization).toBe(LINEAR_TOKEN);
    const body = JSON.parse(String(init?.body)) as {
      variables: { input: { teamId: string; description: string } };
    };
    expect(body.variables.input.teamId).toBe(LINEAR_TEAM_ID);
    expect(body.variables.input.description).toContain("E2");
  });

  it("turns GraphQL errors into a safe provider failure", async () => {
    const { owner, job, workspaceId } = await setupTeamJob();
    await upsertWorkspaceConnector(workspaceId, owner.id, {
      provider: "LINEAR",
      teamId: LINEAR_TEAM_ID,
      token: LINEAR_TOKEN,
    });
    const result = await exportJobToLinear(
      job.id,
      owner.id,
      jsonFetch(200, { errors: [{ message: "invalid input" }] }),
    );
    expect(result).toEqual({
      kind: "PROVIDER_ERROR",
      message:
        "Linear rejected the issue export; verify the workspace connector credentials and permissions.",
    });
  });
});

describe("connector API routes", () => {
  it("enforces session RBAC and never returns a saved token", async () => {
    const { owner, member, workspaceId, job } = await setupTeamJob();
    asUser(member.id);
    const forbidden = await connectorPut(
      new Request(`http://test.local/api/workspaces/${workspaceId}/connectors/github`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "GITHUB",
          repo: "acme/checkout",
          token: GITHUB_TOKEN,
        }),
      }),
      routeContext(workspaceId),
    );
    expect(forbidden.status).toBe(403);

    asUser(owner.id);
    const saved = await connectorPut(
      new Request(`http://test.local/api/workspaces/${workspaceId}/connectors/github`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "GITHUB",
          repo: "acme/checkout",
          token: GITHUB_TOKEN,
        }),
      }),
      routeContext(workspaceId),
    );
    expect(saved.status).toBe(200);
    expect(await saved.clone().text()).not.toContain(GITHUB_TOKEN);
    const listed = await connectorsGet(
      new Request(`http://test.local/api/workspaces/${workspaceId}/connectors`),
      { params: Promise.resolve({ id: workspaceId }) },
    );
    expect(listed.status).toBe(200);
    expect(await listed.text()).not.toContain(GITHUB_TOKEN);

    const prefill = await githubExportPost(
      new Request(`http://test.local/api/jobs/${job.id}/connectors/github`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "prefill" }),
      }),
      { params: Promise.resolve({ id: job.id }) },
    );
    expect(prefill.status).toBe(200);
    expect(await prefill.json()).toMatchObject({
      kind: "prefill",
      url: expect.stringContaining("issues/new"),
    });
  });
});
