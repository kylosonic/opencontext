import { beforeEach, describe, expect, it, vi } from "vitest";

const { authMock } = vi.hoisted(() => ({ authMock: { auth: vi.fn() } }));
vi.mock("@/auth", () => ({ auth: authMock.auth }));

import { POST as importUrlPost } from "@/app/api/imports/url/route";
import { GET as eventsGet } from "@/app/api/jobs/[id]/events/route";
import { POST as rerunPost } from "@/app/api/jobs/[id]/rerun/route";
import { GET as shareGet, POST as sharePost, DELETE as shareDelete } from "@/app/api/jobs/[id]/share/route";
import { POST as linearPost } from "@/app/api/jobs/[id]/connectors/linear/route";
import { POST as billingPortalPost } from "@/app/api/billing/portal/route";
import { GET as alertsGet } from "@/app/api/ops/alerts/route";
import { GET as usageGet } from "@/app/api/ops/usage/route";
import { POST as usageReconcilePost } from "@/app/api/ops/usage/reconcile/route";
import { POST as webhookDispatchPost } from "@/app/api/ops/webhooks/dispatch/route";
import { GET as sharedSourceGet } from "@/app/share/[token]/source/route";
import { GET as workspacesGet, POST as workspacesPost } from "@/app/api/workspaces/route";
import { DELETE as workspaceDelete, PATCH as workspacePatch } from "@/app/api/workspaces/[id]/route";
import { GET as workspaceKeysGet, POST as workspaceKeysPost } from "@/app/api/workspaces/[id]/keys/route";
import { DELETE as workspaceKeyDelete } from "@/app/api/workspaces/[id]/keys/[keyId]/route";
import { GET as workspaceWebhooksGet, POST as workspaceWebhooksPost } from "@/app/api/workspaces/[id]/webhooks/route";
import { DELETE as workspaceWebhookDelete, PATCH as workspaceWebhookPatch } from "@/app/api/workspaces/[id]/webhooks/[webhookId]/route";
import { POST as workspaceWebhookTestPost } from "@/app/api/workspaces/[id]/webhooks/[webhookId]/test/route";
import { GET as workspaceWebhookDeliveriesGet } from "@/app/api/workspaces/[id]/webhooks/[webhookId]/deliveries/route";
import { GET as workspaceInvitesGet, POST as workspaceInvitesPost } from "@/app/api/workspaces/[id]/invites/route";
import { DELETE as workspaceInviteDelete } from "@/app/api/workspaces/[id]/invites/[inviteId]/route";
import { GET as workspaceMembersGet, POST as workspaceMembersPost } from "@/app/api/workspaces/[id]/members/route";
import { DELETE as workspaceMemberDelete, PATCH as workspaceMemberPatch } from "@/app/api/workspaces/[id]/members/[userId]/route";
import { GET as workspaceRolesGet, POST as workspaceRolesPost } from "@/app/api/workspaces/[id]/roles/route";
import { DELETE as workspaceRoleDelete, PATCH as workspaceRolePatch } from "@/app/api/workspaces/[id]/roles/[roleId]/route";
import { GET as workspaceConnectorsGet } from "@/app/api/workspaces/[id]/connectors/route";
import { DELETE as workspaceConnectorDelete, PUT as workspaceConnectorPut } from "@/app/api/workspaces/[id]/connectors/[provider]/route";
import { GET as workspaceScimTokensGet, POST as workspaceScimTokensPost } from "@/app/api/workspaces/[id]/scim-tokens/route";
import { DELETE as workspaceScimTokenDelete } from "@/app/api/workspaces/[id]/scim-tokens/[tokenId]/route";
import { POST as artifactPost } from "@/app/api/worker/jobs/[id]/artifacts/route";
import { POST as workerCompletePost } from "@/app/api/worker/jobs/[id]/complete/route";
import { POST as workerFailPost } from "@/app/api/worker/jobs/[id]/fail/route";
import { POST as workerHeartbeatPost } from "@/app/api/worker/jobs/[id]/heartbeat/route";
import { POST as workerProgressPost } from "@/app/api/worker/jobs/[id]/progress/route";
import { GET as workerSourceGet } from "@/app/api/worker/jobs/[id]/source/route";
import { GET as workerStageDataGet } from "@/app/api/worker/jobs/[id]/stage-data/route";
import { POST as workerStageResultPost } from "@/app/api/worker/jobs/[id]/stage-result/route";
import { resetRateLimits } from "@/server/security/rate-limit";
import { resetDatabase } from "./helpers";

const params = { params: Promise.resolve({ id: "missing-job" }) };
const pathParams = {
  params: Promise.resolve({
    id: "missing-team",
    keyId: "missing-key",
    webhookId: "missing-webhook",
    inviteId: "missing-invite",
    userId: "missing-user",
    roleId: "missing-role",
    provider: "github",
    tokenId: "missing-token",
  }),
};

function request(path: string, method = "GET", body?: string): Request {
  return new Request(`http://test.local${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body,
  });
}

beforeEach(async () => {
  authMock.auth.mockReset();
  authMock.auth.mockResolvedValue(null);
  await resetDatabase();
  await resetRateLimits();
});

describe("Phase 6 direct worker route coverage", () => {
  it("rejects every dynamic worker route without the service token", async () => {
    const responses = await Promise.all([
      artifactPost(request("/api/worker/jobs/missing-job/artifacts", "POST"), params),
      workerCompletePost(request("/api/worker/jobs/missing-job/complete", "POST"), params),
      workerFailPost(request("/api/worker/jobs/missing-job/fail", "POST"), params),
      workerHeartbeatPost(request("/api/worker/jobs/missing-job/heartbeat", "POST"), params),
      workerProgressPost(request("/api/worker/jobs/missing-job/progress", "POST"), params),
      workerSourceGet(request("/api/worker/jobs/missing-job/source"), params),
      workerStageDataGet(request("/api/worker/jobs/missing-job/stage-data"), params),
      workerStageResultPost(request("/api/worker/jobs/missing-job/stage-result", "POST"), params),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(401);
      expect((await response.json()).error.code).toBe("WORKER_UNAUTHORIZED");
    }
  });
});

describe("Phase 6 direct product route coverage", () => {
  it("mounts URL import, live events, rerun, sharing, Linear, and billing handlers", async () => {
    const responses = await Promise.all([
      importUrlPost(request("/api/imports/url", "POST", "{}")),
      eventsGet(request("/api/jobs/missing-job/events"), params),
      rerunPost(request("/api/jobs/missing-job/rerun", "POST", "{}"), params),
      shareGet(request("/api/jobs/missing-job/share"), params),
      sharePost(request("/api/jobs/missing-job/share", "POST"), params),
      shareDelete(request("/api/jobs/missing-job/share", "DELETE"), params),
      linearPost(request("/api/jobs/missing-job/connectors/linear", "POST"), params),
      billingPortalPost(request("/api/billing/portal", "POST", "{}")),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(401);
    }
    expect(await responses[0].json()).toMatchObject({ error: { code: "UNAUTHORIZED" } });
  });

  it("serves public share source errors without requiring a session", async () => {
    const response = await sharedSourceGet(
      request("/share/not-a-token/source"),
      { params: Promise.resolve({ token: "not-a-token" }) },
    );
    expect(response.status).toBe(404);
    expect((await response.json()).error.code).toBe("NOT_FOUND");
  });

  it("mounts all operations endpoints with fail-closed authentication", async () => {
    const responses = await Promise.all([
      alertsGet(request("/api/ops/alerts")),
      usageGet(request("/api/ops/usage")),
      usageReconcilePost(request("/api/ops/usage/reconcile", "POST")),
      webhookDispatchPost(request("/api/ops/webhooks/dispatch", "POST")),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(401);
    }
  });
});

describe("Phase 6 direct workspace route coverage", () => {
  it("mounts team CRUD, API-key, webhook, and invitation handlers", async () => {
    const responses = await Promise.all([
      workspacesGet(),
      workspacesPost(request("/api/workspaces", "POST", "{}")),
      workspacePatch(request("/api/workspaces/missing-team", "PATCH", "{}"), pathParams),
      workspaceDelete(request("/api/workspaces/missing-team", "DELETE"), pathParams),
      workspaceKeysGet(request("/api/workspaces/missing-team/keys"), pathParams),
      workspaceKeysPost(request("/api/workspaces/missing-team/keys", "POST", "{}"), pathParams),
      workspaceKeyDelete(
        request("/api/workspaces/missing-team/keys/missing-key", "DELETE"),
        pathParams,
      ),
      workspaceWebhooksGet(request("/api/workspaces/missing-team/webhooks"), pathParams),
      workspaceWebhooksPost(request("/api/workspaces/missing-team/webhooks", "POST", "{}"), pathParams),
      workspaceWebhookPatch(
        request("/api/workspaces/missing-team/webhooks/missing-webhook", "PATCH", "{}"),
        pathParams,
      ),
      workspaceWebhookDelete(
        request("/api/workspaces/missing-team/webhooks/missing-webhook", "DELETE"),
        pathParams,
      ),
      workspaceWebhookTestPost(
        request("/api/workspaces/missing-team/webhooks/missing-webhook/test", "POST"),
        pathParams,
      ),
      workspaceWebhookDeliveriesGet(
        request("/api/workspaces/missing-team/webhooks/missing-webhook/deliveries"),
        pathParams,
      ),
      workspaceInvitesGet(request("/api/workspaces/missing-team/invites"), pathParams),
      workspaceInvitesPost(request("/api/workspaces/missing-team/invites", "POST", "{}"), pathParams),
      workspaceInviteDelete(
        request("/api/workspaces/missing-team/invites/missing-invite", "DELETE"),
        pathParams,
      ),
      workspaceMembersGet(request("/api/workspaces/missing-team/members"), pathParams),
      workspaceMembersPost(request("/api/workspaces/missing-team/members", "POST", "{}"), pathParams),
      workspaceMemberPatch(
        request("/api/workspaces/missing-team/members/missing-user", "PATCH", "{}"),
        pathParams,
      ),
      workspaceMemberDelete(
        request("/api/workspaces/missing-team/members/missing-user", "DELETE"),
        pathParams,
      ),
      workspaceRolesGet(request("/api/workspaces/missing-team/roles"), pathParams),
      workspaceRolesPost(request("/api/workspaces/missing-team/roles", "POST", "{}"), pathParams),
      workspaceRolePatch(
        request("/api/workspaces/missing-team/roles/missing-role", "PATCH", "{}"),
        pathParams,
      ),
      workspaceRoleDelete(
        request("/api/workspaces/missing-team/roles/missing-role", "DELETE"),
        pathParams,
      ),
      workspaceConnectorsGet(request("/api/workspaces/missing-team/connectors"), pathParams),
      workspaceConnectorPut(
        request("/api/workspaces/missing-team/connectors/github", "PUT", "{}"),
        pathParams,
      ),
      workspaceConnectorDelete(
        request("/api/workspaces/missing-team/connectors/github", "DELETE"),
        pathParams,
      ),
      workspaceScimTokensGet(request("/api/workspaces/missing-team/scim-tokens"), pathParams),
      workspaceScimTokensPost(
        request("/api/workspaces/missing-team/scim-tokens", "POST", "{}"),
        pathParams,
      ),
      workspaceScimTokenDelete(
        request("/api/workspaces/missing-team/scim-tokens/missing-token", "DELETE"),
        pathParams,
      ),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(401);
      expect((await response.json()).error.code).toBe("UNAUTHORIZED");
    }
  });
});
