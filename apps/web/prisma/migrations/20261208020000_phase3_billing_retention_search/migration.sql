-- AlterTable
ALTER TABLE "StripeUsageItem" ADD COLUMN "allocatedAt" DATETIME;

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN "deletedAt" DATETIME;

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_BillingAccount" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "scopeKey" TEXT NOT NULL,
    "userId" TEXT,
    "workspaceId" TEXT,
    "stripeMode" TEXT NOT NULL DEFAULT 'test',
    "stripeCustomerId" TEXT NOT NULL,
    "stripeSubscriptionId" TEXT,
    "stripePriceId" TEXT,
    "subscriptionStatus" TEXT,
    "currentPeriodEnd" DATETIME,
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "lastStripeEventCreated" INTEGER NOT NULL DEFAULT 0,
    "usageBilledMicros" BIGINT NOT NULL DEFAULT 0,
    "usageBilledCents" BIGINT NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "BillingAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "BillingAccount_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_BillingAccount" ("cancelAtPeriodEnd", "createdAt", "currentPeriodEnd", "id", "scopeKey", "stripeCustomerId", "stripeMode", "stripePriceId", "stripeSubscriptionId", "subscriptionStatus", "updatedAt", "userId", "workspaceId") SELECT "cancelAtPeriodEnd", "createdAt", "currentPeriodEnd", "id", "scopeKey", "stripeCustomerId", "stripeMode", "stripePriceId", "stripeSubscriptionId", "subscriptionStatus", "updatedAt", "userId", "workspaceId" FROM "BillingAccount";
DROP TABLE "BillingAccount";
ALTER TABLE "new_BillingAccount" RENAME TO "BillingAccount";
CREATE UNIQUE INDEX "BillingAccount_scopeKey_key" ON "BillingAccount"("scopeKey");
CREATE UNIQUE INDEX "BillingAccount_userId_key" ON "BillingAccount"("userId");
CREATE UNIQUE INDEX "BillingAccount_workspaceId_key" ON "BillingAccount"("workspaceId");
CREATE UNIQUE INDEX "BillingAccount_stripeCustomerId_key" ON "BillingAccount"("stripeCustomerId");
CREATE UNIQUE INDEX "BillingAccount_stripeSubscriptionId_key" ON "BillingAccount"("stripeSubscriptionId");

-- Seed the cumulative cent-boundary ledger from already-synced usage so a
-- deployment does not replay historical invoice items.
UPDATE "BillingAccount"
SET
  "usageBilledMicros" = COALESCE((
    SELECT SUM(u."totalCostMicros")
    FROM "StripeUsageItem" s
    JOIN "UsageRecord" u ON u."id" = s."usageRecordId"
    WHERE s."billingAccountId" = "BillingAccount"."id" AND s."status" = 'SYNCED'
  ), 0),
  "usageBilledCents" = COALESCE((
    SELECT SUM(s."amountCents")
    FROM "StripeUsageItem" s
    WHERE s."billingAccountId" = "BillingAccount"."id" AND s."status" = 'SYNCED'
  ), 0);
CREATE TABLE "new_JobShare" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "jobId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdById" TEXT,
    "expiresAt" DATETIME NOT NULL,
    "revokedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "JobShare_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "JobShare_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_JobShare" ("createdAt", "createdById", "expiresAt", "id", "jobId", "revokedAt", "tokenHash") SELECT "createdAt", "createdById", "expiresAt", "id", "jobId", "revokedAt", "tokenHash" FROM "JobShare";
DROP TABLE "JobShare";
ALTER TABLE "new_JobShare" RENAME TO "JobShare";
CREATE UNIQUE INDEX "JobShare_tokenHash_key" ON "JobShare"("tokenHash");
CREATE INDEX "JobShare_jobId_revokedAt_idx" ON "JobShare"("jobId", "revokedAt");
CREATE INDEX "JobShare_expiresAt_idx" ON "JobShare"("expiresAt");
CREATE TABLE "new_UsageRecord" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "eventKey" TEXT NOT NULL,
    "userId" TEXT,
    "workspaceId" TEXT,
    "jobId" TEXT,
    "kind" TEXT NOT NULL,
    "quantity" REAL NOT NULL DEFAULT 0,
    "unit" TEXT NOT NULL,
    "unitCostMicros" INTEGER NOT NULL DEFAULT 0,
    "totalCostMicros" INTEGER NOT NULL DEFAULT 0,
    "provider" TEXT,
    "model" TEXT,
    "metadata" JSONB,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UsageRecord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "UsageRecord_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "UsageRecord_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_UsageRecord" ("createdAt", "eventKey", "id", "jobId", "kind", "metadata", "model", "provider", "quantity", "totalCostMicros", "unit", "unitCostMicros", "userId", "workspaceId") SELECT "createdAt", "eventKey", "id", "jobId", "kind", "metadata", "model", "provider", "quantity", "totalCostMicros", "unit", "unitCostMicros", "userId", "workspaceId" FROM "UsageRecord";
DROP TABLE "UsageRecord";
ALTER TABLE "new_UsageRecord" RENAME TO "UsageRecord";
CREATE UNIQUE INDEX "UsageRecord_eventKey_key" ON "UsageRecord"("eventKey");
CREATE INDEX "UsageRecord_userId_createdAt_idx" ON "UsageRecord"("userId", "createdAt");
CREATE INDEX "UsageRecord_workspaceId_createdAt_idx" ON "UsageRecord"("workspaceId", "createdAt");
CREATE INDEX "UsageRecord_jobId_idx" ON "UsageRecord"("jobId");
CREATE TABLE "new_VisualObservation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "jobId" TEXT NOT NULL,
    "frameId" TEXT,
    "timestampSec" REAL NOT NULL,
    "certainty" TEXT NOT NULL DEFAULT 'OBSERVED',
    "sceneTitle" TEXT,
    "visualDescription" TEXT,
    "uiElements" JSONB NOT NULL,
    "visibleText" JSONB NOT NULL,
    "visibleTextSearch" TEXT NOT NULL DEFAULT '',
    "interactions" JSONB NOT NULL,
    "layoutDescription" TEXT,
    "designObservations" JSONB NOT NULL,
    "importantChanges" JSONB NOT NULL,
    "provider" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "VisualObservation_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_VisualObservation" ("certainty", "createdAt", "designObservations", "frameId", "id", "importantChanges", "interactions", "jobId", "layoutDescription", "provider", "sceneTitle", "timestampSec", "uiElements", "visibleText", "visualDescription") SELECT "certainty", "createdAt", "designObservations", "frameId", "id", "importantChanges", "interactions", "jobId", "layoutDescription", "provider", "sceneTitle", "timestampSec", "uiElements", "visibleText", "visualDescription" FROM "VisualObservation";
DROP TABLE "VisualObservation";
ALTER TABLE "new_VisualObservation" RENAME TO "VisualObservation";
CREATE INDEX "VisualObservation_jobId_timestampSec_idx" ON "VisualObservation"("jobId", "timestampSec");
CREATE INDEX "VisualObservation_createdAt_id_idx" ON "VisualObservation"("createdAt", "id");
CREATE TABLE "new_WebhookEndpoint" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT,
    "workspaceId" TEXT,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "secretEncrypted" TEXT NOT NULL,
    "secretPrefix" TEXT NOT NULL,
    "events" JSONB NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "WebhookEndpoint_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "WebhookEndpoint_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_WebhookEndpoint" ("createdAt", "enabled", "events", "id", "name", "secretEncrypted", "secretPrefix", "updatedAt", "url", "userId", "workspaceId") SELECT "createdAt", "enabled", "events", "id", "name", "secretEncrypted", "secretPrefix", "updatedAt", "url", "userId", "workspaceId" FROM "WebhookEndpoint";
DROP TABLE "WebhookEndpoint";
ALTER TABLE "new_WebhookEndpoint" RENAME TO "WebhookEndpoint";
CREATE INDEX "WebhookEndpoint_userId_enabled_idx" ON "WebhookEndpoint"("userId", "enabled");
CREATE INDEX "WebhookEndpoint_workspaceId_enabled_idx" ON "WebhookEndpoint"("workspaceId", "enabled");
CREATE TABLE "new_WorkspaceConnector" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workspaceId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "configJson" JSONB NOT NULL,
    "secretEncrypted" TEXT NOT NULL,
    "secretPrefix" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "WorkspaceConnector_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WorkspaceConnector_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_WorkspaceConnector" ("configJson", "createdAt", "createdById", "id", "provider", "secretEncrypted", "secretPrefix", "updatedAt", "workspaceId") SELECT "configJson", "createdAt", "createdById", "id", "provider", "secretEncrypted", "secretPrefix", "updatedAt", "workspaceId" FROM "WorkspaceConnector";
DROP TABLE "WorkspaceConnector";
ALTER TABLE "new_WorkspaceConnector" RENAME TO "WorkspaceConnector";
CREATE INDEX "WorkspaceConnector_workspaceId_updatedAt_idx" ON "WorkspaceConnector"("workspaceId", "updatedAt");
CREATE UNIQUE INDEX "WorkspaceConnector_workspaceId_provider_key" ON "WorkspaceConnector"("workspaceId", "provider");
CREATE TABLE "new_WorkspaceScimToken" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdById" TEXT,
    "lastUsedAt" DATETIME,
    "revokedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WorkspaceScimToken_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WorkspaceScimToken_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_WorkspaceScimToken" ("createdAt", "createdById", "id", "lastUsedAt", "name", "prefix", "revokedAt", "tokenHash", "workspaceId") SELECT "createdAt", "createdById", "id", "lastUsedAt", "name", "prefix", "revokedAt", "tokenHash", "workspaceId" FROM "WorkspaceScimToken";
DROP TABLE "WorkspaceScimToken";
ALTER TABLE "new_WorkspaceScimToken" RENAME TO "WorkspaceScimToken";
CREATE UNIQUE INDEX "WorkspaceScimToken_tokenHash_key" ON "WorkspaceScimToken"("tokenHash");
CREATE INDEX "WorkspaceScimToken_workspaceId_revokedAt_idx" ON "WorkspaceScimToken"("workspaceId", "revokedAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "OCRObservation_createdAt_id_idx" ON "OCRObservation"("createdAt", "id");

-- CreateIndex
CREATE INDEX "TranscriptSegment_createdAt_id_idx" ON "TranscriptSegment"("createdAt", "id");

-- CreateIndex
CREATE INDEX "Workspace_deletedAt_idx" ON "Workspace"("deletedAt");

-- Normalize legacy visibleText JSON into plain text so punctuation in JSON
-- syntax cannot produce false-positive evidence matches.
UPDATE "VisualObservation"
SET "visibleTextSearch" = COALESCE(
  (
    SELECT group_concat(value, ' ')
    FROM json_each(
      CASE
        WHEN json_valid("visibleText") THEN "visibleText"
        ELSE '[]'
      END
    )
    WHERE type = 'text'
  ),
  ''
);
