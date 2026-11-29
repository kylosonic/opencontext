-- CreateEnum
CREATE TYPE "ConnectorProvider" AS ENUM ('GITHUB', 'LINEAR', 'SLACK');

-- CreateTable
CREATE TABLE "WorkspaceConnector" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "provider" "ConnectorProvider" NOT NULL,
    "configJson" JSONB NOT NULL,
    "secretEncrypted" TEXT NOT NULL,
    "secretPrefix" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceConnector_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceConnector_workspaceId_provider_key" ON "WorkspaceConnector"("workspaceId", "provider");

-- CreateIndex
CREATE INDEX "WorkspaceConnector_workspaceId_updatedAt_idx" ON "WorkspaceConnector"("workspaceId", "updatedAt");

-- AddForeignKey
ALTER TABLE "WorkspaceConnector" ADD CONSTRAINT "WorkspaceConnector_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceConnector" ADD CONSTRAINT "WorkspaceConnector_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
