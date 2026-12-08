import { readJsonBody, withErrorHandling } from "@/server/api-helpers";
import { prisma } from "@/server/db/prisma";
import { consumeRateLimit, RATE_LIMITS } from "@/server/security/rate-limit";
import {
  authenticateScimToken,
  normalizeScimWorkspaceRole,
  scimErrorResponse,
  scimResponse,
  scimUserResource,
} from "@/server/workspaces";
import type { WorkspaceRole } from "@prisma/client";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

function extractUpdates(body: Record<string, unknown>): {
  active?: boolean;
  displayName?: string;
  role?: WorkspaceRole;
  clearDisplayName?: boolean;
  clearCustomRole?: boolean;
} {
  const updates: ReturnType<typeof extractUpdates> = {};
  const bool = (value: unknown): boolean | undefined =>
    typeof value === "boolean"
      ? value
      : value === "true"
        ? true
        : value === "false"
          ? false
          : undefined;
  const applyBoolean = (value: unknown) => {
    const parsed = bool(value);
    if (parsed !== undefined) updates.active = parsed;
  };
  const applyRole = (value: unknown) => {
    if (!Array.isArray(value) || !value[0] || typeof value[0] !== "object") return;
    const role = normalizeScimWorkspaceRole(
      (value[0] as { value?: unknown }).value,
    );
    updates.role = role;
    updates.clearCustomRole = true;
  };
  const applyDisplayName = (value: unknown) => {
    if (typeof value === "string" && value.trim()) {
      updates.displayName = value.trim().slice(0, 120);
    }
  };
  applyBoolean(body.active);
  if (typeof body.displayName === "string" && body.displayName.trim()) {
    applyDisplayName(body.displayName);
  }
  applyRole(body.roles);
  if (Array.isArray(body.Operations)) {
    for (const op of body.Operations) {
      if (!op || typeof op !== "object") continue;
      const entry = op as { op?: unknown; path?: unknown; value?: unknown };
      const operation = typeof entry.op === "string" ? entry.op.toLowerCase() : "replace";
      if (!["add", "replace", "remove"].includes(operation)) continue;
      const path = typeof entry.path === "string" ? entry.path.toLowerCase() : "";
      if (operation === "remove" && path === "active") {
        updates.active = false;
      } else if (operation === "remove" && path === "displayname") {
        updates.clearDisplayName = true;
      } else if (operation === "remove" && path === "roles") {
        updates.clearCustomRole = true;
      } else if (path === "active") {
        applyBoolean(entry.value);
      } else if (path === "displayname") {
        applyDisplayName(entry.value);
      } else if (path === "roles") {
        applyRole(entry.value);
      } else if (path === "" && entry.value && typeof entry.value === "object") {
        const val = entry.value as Record<string, unknown>;
        applyBoolean(val.active);
        applyDisplayName(val.displayName);
        applyRole(val.roles);
      }
    }
  }
  return updates;
}

/** GET /api/scim/v2/Users/[id] — fetch one workspace member as a SCIM User. */
export async function GET(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  return withErrorHandling(async () => {
    const authCtx = await authenticateScimToken(request);
    if (!authCtx) return scimErrorResponse(401, "Invalid or missing SCIM bearer token");
    const limit = await consumeRateLimit(
      `scim:${authCtx.workspaceId}`,
      RATE_LIMITS.scim.limit,
      RATE_LIMITS.scim.windowMs,
    );
    if (!limit.allowed) return scimErrorResponse(429, "SCIM rate limit exceeded");

    const { id } = await context.params;
    const member = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: authCtx.workspaceId, userId: id } },
      include: { user: true, customRole: { select: { id: true, name: true } } },
    });
    if (!member) return scimErrorResponse(404, "User not found in workspace");
    return scimResponse(scimUserResource(member));
  });
}

async function handleScimUserUpdate(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  return withErrorHandling(async () => {
    const authCtx = await authenticateScimToken(request);
    if (!authCtx) return scimErrorResponse(401, "Invalid or missing SCIM bearer token");
    const limit = await consumeRateLimit(
      `scim:${authCtx.workspaceId}`,
      RATE_LIMITS.scim.limit,
      RATE_LIMITS.scim.windowMs,
    );
    if (!limit.allowed) return scimErrorResponse(429, "SCIM rate limit exceeded");

    const parsedBody = await readJsonBody(request, 16_384);
    if (!parsedBody.ok) {
      return scimErrorResponse(400, "Request body must be valid JSON", "invalidSyntax");
    }
    if (
      !parsedBody.value ||
      typeof parsedBody.value !== "object" ||
      Array.isArray(parsedBody.value)
    ) {
      return scimErrorResponse(400, "Invalid SCIM payload", "invalidSyntax");
    }
    const body = parsedBody.value as Record<string, unknown>;

    const { id } = await context.params;
    const updates = extractUpdates(body);

    const outcome = await prisma.$transaction(async (tx) => {
      const existing = await tx.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: authCtx.workspaceId, userId: id } },
        include: { user: true, customRole: { select: { id: true, name: true } } },
      });
      if (!existing) return { kind: "NOT_FOUND" as const };

      if (updates.active === false) {
        if (existing.role === "OWNER") {
          const owners = await tx.workspaceMember.count({
            where: { workspaceId: authCtx.workspaceId, role: "OWNER" },
          });
          if (owners <= 1) return { kind: "LAST_OWNER" as const };
        }
        await tx.workspaceMember.delete({
          where: { workspaceId_userId: { workspaceId: authCtx.workspaceId, userId: id } },
        });
        return {
          kind: "DEACTIVATED" as const,
          resource: { ...scimUserResource(existing), active: false },
        };
      }

      if (updates.displayName) {
        await tx.workspaceMember.update({
          where: { workspaceId_userId: { workspaceId: authCtx.workspaceId, userId: id } },
          data: { displayName: updates.displayName },
        });
      }

      if (updates.clearDisplayName && !updates.displayName) {
        await tx.workspaceMember.update({
          where: { workspaceId_userId: { workspaceId: authCtx.workspaceId, userId: id } },
          data: { displayName: null },
        });
      }

      if (updates.role && existing.role !== "OWNER") {
        await tx.workspaceMember.update({
          where: { workspaceId_userId: { workspaceId: authCtx.workspaceId, userId: id } },
          data: { role: updates.role, customRoleId: null },
        });
      } else if (updates.clearCustomRole && existing.role !== "OWNER") {
        await tx.workspaceMember.update({
          where: { workspaceId_userId: { workspaceId: authCtx.workspaceId, userId: id } },
          data: { customRoleId: null },
        });
      }

      const refreshed = await tx.workspaceMember.findUniqueOrThrow({
        where: { workspaceId_userId: { workspaceId: authCtx.workspaceId, userId: id } },
        include: { user: true, customRole: { select: { id: true, name: true } } },
      });
      return { kind: "OK" as const, resource: scimUserResource(refreshed) };
    });

    if (outcome.kind === "NOT_FOUND") {
      return scimErrorResponse(404, "User not found in workspace");
    }
    if (outcome.kind === "LAST_OWNER") {
      return scimErrorResponse(
        409,
        "Cannot deactivate or demote the sole workspace owner",
        "mutability",
      );
    }
    return scimResponse(outcome.resource);
  });
}

export async function PUT(request: Request, context: RouteContext): Promise<Response> {
  return handleScimUserUpdate(request, context);
}

export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  return handleScimUserUpdate(request, context);
}

/** DELETE /api/scim/v2/Users/[id] — deprovision a member from the workspace. */
export async function DELETE(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  return withErrorHandling(async () => {
    const authCtx = await authenticateScimToken(request);
    if (!authCtx) return scimErrorResponse(401, "Invalid or missing SCIM bearer token");
    const limit = await consumeRateLimit(
      `scim:${authCtx.workspaceId}`,
      RATE_LIMITS.scim.limit,
      RATE_LIMITS.scim.windowMs,
    );
    if (!limit.allowed) return scimErrorResponse(429, "SCIM rate limit exceeded");

    const { id } = await context.params;
    const result = await prisma.$transaction(async (tx) => {
      const member = await tx.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: authCtx.workspaceId, userId: id } },
        select: { role: true },
      });
      if (!member) return "NOT_FOUND" as const;
      if (member.role === "OWNER") {
        const owners = await tx.workspaceMember.count({
          where: { workspaceId: authCtx.workspaceId, role: "OWNER" },
        });
        if (owners <= 1) return "LAST_OWNER" as const;
      }
      await tx.workspaceMember.delete({
        where: { workspaceId_userId: { workspaceId: authCtx.workspaceId, userId: id } },
      });
      return "OK" as const;
    });

    if (result === "NOT_FOUND") {
      return scimErrorResponse(404, "User not found in workspace");
    }
    if (result === "LAST_OWNER") {
      return scimErrorResponse(
        409,
        "Cannot deprovision the sole workspace owner",
        "mutability",
      );
    }
    return new Response(null, {
      status: 204,
      headers: { "Cache-Control": "no-store" },
    });
  });
}
