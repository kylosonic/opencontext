-- Required by the GIN trigram evidence-search indexes below.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- DropForeignKey
ALTER TABLE "JobShare" DROP CONSTRAINT "JobShare_createdById_fkey";

-- DropForeignKey
ALTER TABLE "UsageRecord" DROP CONSTRAINT "UsageRecord_userId_fkey";

-- DropForeignKey
ALTER TABLE "WebhookEndpoint" DROP CONSTRAINT "WebhookEndpoint_userId_fkey";

-- DropForeignKey
ALTER TABLE "WorkspaceConnector" DROP CONSTRAINT "WorkspaceConnector_createdById_fkey";

-- DropForeignKey
ALTER TABLE "WorkspaceScimToken" DROP CONSTRAINT "WorkspaceScimToken_createdById_fkey";

-- AlterTable
ALTER TABLE "BillingAccount" ADD COLUMN     "lastStripeEventCreated" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "usageBilledCents" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "usageBilledMicros" BIGINT NOT NULL DEFAULT 0;

-- Seed the cumulative cent-boundary ledger from already-synced usage so a
-- deployment does not replay historical invoice items.
UPDATE "BillingAccount" ba
SET
  "usageBilledMicros" = COALESCE((
    SELECT SUM(u."totalCostMicros")
    FROM "StripeUsageItem" s
    JOIN "UsageRecord" u ON u."id" = s."usageRecordId"
    WHERE s."billingAccountId" = ba."id" AND s."status" = 'SYNCED'
  ), 0),
  "usageBilledCents" = COALESCE((
    SELECT SUM(s."amountCents")
    FROM "StripeUsageItem" s
    WHERE s."billingAccountId" = ba."id" AND s."status" = 'SYNCED'
  ), 0);

-- AlterTable
ALTER TABLE "JobShare" ALTER COLUMN "createdById" DROP NOT NULL;

-- AlterTable
ALTER TABLE "StripeUsageItem" ADD COLUMN     "allocatedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "UsageRecord" ALTER COLUMN "userId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "VisualObservation" ADD COLUMN     "visibleTextSearch" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "WebhookEndpoint" ALTER COLUMN "userId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "deletedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "WorkspaceConnector" ALTER COLUMN "createdById" DROP NOT NULL;

-- AlterTable
ALTER TABLE "WorkspaceScimToken" ALTER COLUMN "createdById" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "Job_displayName_trgm_idx" ON "Job" USING GIN ("displayName" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "OCRObservation_createdAt_id_idx" ON "OCRObservation"("createdAt", "id");

-- CreateIndex
CREATE INDEX "OCRObservation_text_trgm_idx" ON "OCRObservation" USING GIN ("text" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "TranscriptSegment_createdAt_id_idx" ON "TranscriptSegment"("createdAt", "id");

-- CreateIndex
CREATE INDEX "TranscriptSegment_text_trgm_idx" ON "TranscriptSegment" USING GIN ("text" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "VisualObservation_createdAt_id_idx" ON "VisualObservation"("createdAt", "id");

-- CreateIndex
CREATE INDEX "VisualObservation_sceneTitle_trgm_idx" ON "VisualObservation" USING GIN ("sceneTitle" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "VisualObservation_visualDescription_trgm_idx" ON "VisualObservation" USING GIN ("visualDescription" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "VisualObservation_visibleTextSearch_trgm_idx" ON "VisualObservation" USING GIN ("visibleTextSearch" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Workspace_deletedAt_idx" ON "Workspace"("deletedAt");

-- Normalize legacy JSON visible-text arrays without matching JSON punctuation.
UPDATE "VisualObservation" v
SET "visibleTextSearch" = COALESCE(
  (
    SELECT string_agg(value, ' ' ORDER BY ordinality)
    FROM jsonb_array_elements_text(v."visibleText") WITH ORDINALITY AS item(value, ordinality)
  ),
  ''
);

-- AddForeignKey
ALTER TABLE "WebhookEndpoint" ADD CONSTRAINT "WebhookEndpoint_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceConnector" ADD CONSTRAINT "WorkspaceConnector_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceScimToken" ADD CONSTRAINT "WorkspaceScimToken_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobShare" ADD CONSTRAINT "JobShare_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UsageRecord" ADD CONSTRAINT "UsageRecord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

