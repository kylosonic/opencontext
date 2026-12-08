import type { WorkspaceRole } from "@prisma/client";
import { prisma } from "@/server/db/prisma";
import { storage } from "@/server/storage";
import {
  grantedPermissionsForAssignment,
  hasWorkspacePermission,
  validateWorkspaceCustomRoleId,
  workspacePermissions,
  WORKSPACE_PERMISSIONS,
  type WorkspacePermission,
} from "./roles";

const WORKSPACE_NAME_MAX = 80;
const MEMBER_IDENTIFIER_MAX = 255;

export const WORKSPACE_ROLES = ["ADMIN", "MEMBER", "VIEWER"] as const;
export const WORKSPACE_ALL_ROLES = [
  "OWNER",
  "ADMIN",
  "MEMBER",
  "VIEWER",
] as const;

export type WorkspaceSummary = {
  id: string;
  name: string;
  role: WorkspaceRole;
  memberCount: number;
  jobCount: number;
};

function normalizeWorkspaceName(name: string): string | null {
  const normalized = name.trim().replace(/\s+/g, " ");
  if (!normalized || normalized.length > WORKSPACE_NAME_MAX) return null;
  return normalized;
}

function hasFullAdminPermissions(permissions: Set<WorkspacePermission>): boolean {
  return WORKSPACE_PERMISSIONS.every((permission) => permissions.has(permission));
}

function isPermissionSubset(
  granted: Set<WorkspacePermission>,
  actor: Set<WorkspacePermission>,
): boolean {
  for (const permission of granted) {
    if (!actor.has(permission)) return false;
  }
  return true;
}

export async function listWorkspaces(userId: string): Promise<WorkspaceSummary[]> {
  const memberships = await prisma.workspaceMember.findMany({
    where: { userId, workspace: { deletedAt: null } },
    include: {
      workspace: {
        include: {
          _count: { select: { members: true, jobs: true } },
        },
      },
    },
    orderBy: { workspace: { createdAt: "asc" } },
  });
  return memberships.map((membership) => ({
    id: membership.workspace.id,
    name: membership.workspace.name,
    role: membership.role,
    memberCount: membership.workspace._count.members,
    jobCount: membership.workspace._count.jobs,
  }));
}

export async function workspaceRole(
  workspaceId: string,
  userId: string,
): Promise<WorkspaceRole | null> {
  const membership = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    select: { role: true },
  });
  return membership?.role ?? null;
}

export async function canAccessWorkspace(
  workspaceId: string,
  userId: string,
): Promise<boolean> {
  return (await workspaceRole(workspaceId, userId)) !== null;
}

/** Whether a user may upload, import, or re-run jobs inside a workspace. */
export async function canContributeToWorkspace(
  workspaceId: string,
  userId: string,
): Promise<boolean> {
  return hasWorkspacePermission(workspaceId, userId, "jobs:create");
}

export async function createWorkspace(userId: string, name: string) {
  const normalized = normalizeWorkspaceName(name);
  if (!normalized) {
    return { kind: "INVALID" as const };
  }
  return {
    kind: "OK" as const,
    workspace: await prisma.workspace.create({
      data: {
        name: normalized,
        members: { create: { userId, role: "OWNER" } },
      },
      include: { _count: { select: { members: true, jobs: true } } },
    }),
  };
}

export type RenameWorkspaceResult =
  | { kind: "INVALID" }
  | { kind: "NOT_FOUND" }
  | { kind: "FORBIDDEN" }
  | { kind: "OK"; workspace: WorkspaceSummary };

export async function renameWorkspace(
  workspaceId: string,
  actorId: string,
  name: string,
): Promise<RenameWorkspaceResult> {
  const normalized = normalizeWorkspaceName(name);
  if (!normalized) return { kind: "INVALID" };
  const actorRole = await workspaceRole(workspaceId, actorId);
  if (!actorRole) return { kind: "NOT_FOUND" };
  if (actorRole !== "OWNER" && actorRole !== "ADMIN") {
    return { kind: "FORBIDDEN" };
  }
  const updated = await prisma.workspace.update({
    where: { id: workspaceId },
    data: { name: normalized },
    include: { _count: { select: { members: true, jobs: true } } },
  });
  return {
    kind: "OK",
    workspace: {
      id: updated.id,
      name: updated.name,
      role: actorRole,
      memberCount: updated._count.members,
      jobCount: updated._count.jobs,
    },
  };
}

export type DeleteWorkspaceResult =
  | { kind: "NOT_FOUND" }
  | { kind: "FORBIDDEN" }
  | { kind: "ACTIVE_SUBSCRIPTION" }
  | { kind: "STORAGE_ERROR" }
  | { kind: "OK" };

export async function deleteWorkspace(
  workspaceId: string,
  actorId: string,
): Promise<DeleteWorkspaceResult> {
  const actorRole = await workspaceRole(workspaceId, actorId);
  if (!actorRole) return { kind: "NOT_FOUND" };
  if (actorRole !== "OWNER") return { kind: "FORBIDDEN" };
  const workspace = await prisma.workspace.findFirst({
    where: { id: workspaceId, deletedAt: null },
    select: {
      id: true,
      billingAccount: {
        select: { stripeSubscriptionId: true, subscriptionStatus: true },
      },
      jobs: {
        select: { sourceKey: true, media: { select: { key: true } } },
      },
      uploads: {
        select: { tempKey: true, multipartUploadId: true },
      },
    },
  });
  if (!workspace) return { kind: "NOT_FOUND" };

  const activeSubscription =
    Boolean(workspace.billingAccount?.stripeSubscriptionId) &&
    !["canceled", "incomplete_expired"].includes(
      workspace.billingAccount?.subscriptionStatus ?? "",
    );
  if (activeSubscription) return { kind: "ACTIVE_SUBSCRIPTION" };

  const keys = new Set<string>();
  for (const job of workspace.jobs) {
    if (job.sourceKey) keys.add(job.sourceKey);
    for (const media of job.media) keys.add(media.key);
  }
  for (const upload of workspace.uploads) {
    keys.add(upload.tempKey);
    if (upload.multipartUploadId) {
      try {
        await storage.abortMultipartUpload(upload.tempKey, upload.multipartUploadId);
      } catch (error) {
        console.error("Workspace deletion multipart abort failed:", error);
        return { kind: "STORAGE_ERROR" };
      }
    }
  }
  try {
    await storage.deleteMany([...keys]);
  } catch (error) {
    console.error("Workspace deletion object cleanup failed:", error);
    return { kind: "STORAGE_ERROR" };
  }

  const deletedAt = new Date();
  await prisma.$transaction(async (tx) => {
    // Preserve UsageRecord and BillingAccount rows, and keep the Workspace row
    // as a deleted history anchor. Remove everything that grants live access.
    await tx.job.deleteMany({ where: { workspaceId } });
    await tx.uploadIntent.deleteMany({ where: { workspaceId } });
    await tx.webhookEndpoint.deleteMany({ where: { workspaceId } });
    await tx.workspaceConnector.deleteMany({ where: { workspaceId } });
    await tx.workspaceScimToken.deleteMany({ where: { workspaceId } });
    await tx.workspaceInvite.deleteMany({ where: { workspaceId } });
    await tx.apiKey.deleteMany({ where: { workspaceId } });
    await tx.workspaceMember.deleteMany({ where: { workspaceId } });
    await tx.workspaceCustomRole.deleteMany({ where: { workspaceId } });
    await tx.workspace.update({
      where: { id: workspaceId },
      data: { deletedAt },
    });
  });
  return { kind: "OK" };
}

export type AddMemberResult =
  | { kind: "NOT_FOUND" }
  | { kind: "FORBIDDEN" }
  | { kind: "INVALID_CUSTOM_ROLE" }
  | { kind: "USER_NOT_FOUND" }
  | { kind: "ALREADY_MEMBER" }
  | { kind: "OK"; user: { id: string; name: string | null; email: string | null } };

/** Add an existing OpenContext user by email or GitHub login. */
export async function addWorkspaceMember(
  workspaceId: string,
  actorId: string,
  identifier: string,
  role: (typeof WORKSPACE_ROLES)[number],
  customRoleId?: string | null,
): Promise<AddMemberResult> {
  const actorRole = await workspaceRole(workspaceId, actorId);
  if (!actorRole) return { kind: "NOT_FOUND" as const };
  if (!(await hasWorkspacePermission(workspaceId, actorId, "members:manage"))) {
    return { kind: "FORBIDDEN" as const };
  }
  if (
    customRoleId &&
    (await validateWorkspaceCustomRoleId(workspaceId, customRoleId)) === "INVALID"
  ) {
    return { kind: "INVALID_CUSTOM_ROLE" as const };
  }
  const normalized = identifier.trim();
  if (!normalized || normalized.length > MEMBER_IDENTIFIER_MAX) {
    return { kind: "USER_NOT_FOUND" };
  }
  const user = await prisma.user.findFirst({
    where: {
      OR: [{ email: normalized.toLowerCase() }, { githubLogin: normalized }],
    },
    select: { id: true, name: true, email: true },
  });
  if (!user) return { kind: "USER_NOT_FOUND" as const };
  if (await workspaceRole(workspaceId, user.id))
    return { kind: "ALREADY_MEMBER" as const };
  if (actorRole !== "OWNER") {
    if (actorId === user.id) return { kind: "FORBIDDEN" as const };
    const actorPermissions = await workspacePermissions(workspaceId, actorId);
    if (role === "ADMIN" && !hasFullAdminPermissions(actorPermissions)) {
      return { kind: "FORBIDDEN" as const };
    }
    const granted = await grantedPermissionsForAssignment(
      workspaceId,
      role,
      customRoleId,
    );
    if (!granted || !isPermissionSubset(granted, actorPermissions)) {
      return { kind: "FORBIDDEN" as const };
    }
  }
  await prisma.workspaceMember.create({
    data: {
      workspaceId,
      userId: user.id,
      role,
      customRoleId: customRoleId || null,
    },
  });
  return { kind: "OK", user };
}

export type UpdateMemberRoleResult =
  | { kind: "NOT_FOUND" }
  | { kind: "FORBIDDEN" }
  | { kind: "INVALID_CUSTOM_ROLE" }
  | { kind: "LAST_OWNER" }
  | { kind: "OK"; userId: string; role: WorkspaceRole; customRoleId: string | null };

export async function updateWorkspaceMemberRole(
  workspaceId: string,
  actorId: string,
  targetUserId: string,
  nextRole: WorkspaceRole,
  customRoleId?: string | null,
): Promise<UpdateMemberRoleResult> {
  const actorRole = await workspaceRole(workspaceId, actorId);
  if (!actorRole) return { kind: "NOT_FOUND" };
  if (!(await hasWorkspacePermission(workspaceId, actorId, "members:manage"))) {
    return { kind: "FORBIDDEN" };
  }
  const targetRole = await workspaceRole(workspaceId, targetUserId);
  if (!targetRole) return { kind: "NOT_FOUND" };
  if (
    actorRole !== "OWNER" &&
    (nextRole === "OWNER" ||
      targetRole === "OWNER" ||
      (targetRole === "ADMIN" && actorId !== targetUserId))
  ) {
    return { kind: "FORBIDDEN" };
  }
  if (
    customRoleId &&
    (await validateWorkspaceCustomRoleId(workspaceId, customRoleId)) === "INVALID"
  ) {
    return { kind: "INVALID_CUSTOM_ROLE" };
  }
  if (actorRole !== "OWNER") {
    const actorPermissions = await workspacePermissions(workspaceId, actorId);
    if (
      nextRole === "OWNER" ||
      (nextRole === "ADMIN" && actorId !== targetUserId)
    ) {
      if (!hasFullAdminPermissions(actorPermissions)) {
        return { kind: "FORBIDDEN" };
      }
    }
    const granted = await grantedPermissionsForAssignment(
      workspaceId,
      nextRole,
      customRoleId,
    );
    if (!granted || !isPermissionSubset(granted, actorPermissions)) {
      return { kind: "FORBIDDEN" };
    }
  }

  return prisma.$transaction(async (tx) => {
    if (targetRole === "OWNER" && nextRole !== "OWNER") {
      const owners = await tx.workspaceMember.count({
        where: { workspaceId, role: "OWNER" },
      });
      if (owners <= 1) return { kind: "LAST_OWNER" as const };
    }
    const nextCustomRoleId =
      nextRole === "OWNER"
        ? null
        : customRoleId === undefined
          ? undefined
          : customRoleId || null;
    const updated = await tx.workspaceMember.update({
      where: { workspaceId_userId: { workspaceId, userId: targetUserId } },
      data: {
        role: nextRole,
        ...(nextCustomRoleId !== undefined ? { customRoleId: nextCustomRoleId } : {}),
      },
    });
    return {
      kind: "OK" as const,
      userId: updated.userId,
      role: updated.role,
      customRoleId: updated.customRoleId ?? null,
    };
  });
}

export type RemoveMemberResult =
  | { kind: "NOT_FOUND" }
  | { kind: "FORBIDDEN" }
  | { kind: "LAST_OWNER" }
  | { kind: "OK" };

export async function removeWorkspaceMember(
  workspaceId: string,
  actorId: string,
  targetUserId: string,
): Promise<RemoveMemberResult> {
  const actorRole = await workspaceRole(workspaceId, actorId);
  if (!actorRole) return { kind: "NOT_FOUND" };
  const targetRole = await workspaceRole(workspaceId, targetUserId);
  if (!targetRole) return { kind: "NOT_FOUND" };

  if (actorId !== targetUserId) {
    if (!(await hasWorkspacePermission(workspaceId, actorId, "members:manage"))) {
      return { kind: "FORBIDDEN" };
    }
    if (
      actorRole !== "OWNER" &&
      (targetRole === "OWNER" || targetRole === "ADMIN")
    ) {
      return { kind: "FORBIDDEN" };
    }
  }

  return prisma.$transaction(async (tx) => {
    if (targetRole === "OWNER") {
      const owners = await tx.workspaceMember.count({
        where: { workspaceId, role: "OWNER" },
      });
      if (owners <= 1) return { kind: "LAST_OWNER" as const };
    }
    await tx.workspaceMember.delete({
      where: { workspaceId_userId: { workspaceId, userId: targetUserId } },
    });
    return { kind: "OK" as const };
  });
}

export async function listWorkspaceMembers(workspaceId: string, userId: string) {
  if (!(await workspaceRole(workspaceId, userId))) return null;
  return prisma.workspaceMember.findMany({
    where: { workspaceId },
    include: {
      user: { select: { id: true, name: true, email: true, githubLogin: true } },
      customRole: { select: { id: true, name: true, permissions: true } },
    },
    orderBy: { createdAt: "asc" },
  });
}

/** A job owner or permitted workspace member may manage a job. */
export async function canManageJob(
  job: { userId: string; workspaceId: string | null },
  userId: string,
  permission: WorkspacePermission = "jobs:edit",
): Promise<boolean> {
  if (!job.workspaceId) return job.userId === userId;
  const permissions = await workspacePermissions(job.workspaceId, userId);
  if (permissions.size === 0) return false;
  if (permissions.has(permission)) return true;
  // A team creator who remains an active contributor can continue editing
  // their own job after losing an explicit edit grant, but never after being
  // removed, downgraded to VIEWER, or deprovisioned by SCIM.
  return (
    job.userId === userId &&
    permission === "jobs:edit" &&
    permissions.has("jobs:create")
  );
}

export * from "./invites";
export * from "./roles";
export * from "./scim";
