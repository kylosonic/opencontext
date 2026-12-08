import { prisma } from "@/server/db/prisma";
import { retentionDaysFromEnv } from "@/server/jobs/retention";
import { storage } from "@/server/storage";

export interface RetentionSweepResult {
  scanned: number;
  deleted: number;
}

/**
 * Retention sweeper (jobs.md B9; trigger: POST /api/admin/retention-sweep).
 * Completed and incomplete jobs use separately configurable expiry windows
 * (14 and 7 days by default). Removes stored objects first, then the rows.
 * Idempotent — a second sweep finds nothing.
 */
export async function retentionSweep(): Promise<RetentionSweepResult> {
  const now = Date.now();
  const DAY = 24 * 60 * 60 * 1000;
  const { completedDays, incompleteDays } = retentionDaysFromEnv();
  const completedCutoff = new Date(now - completedDays * DAY);
  const incompleteCutoff = new Date(now - incompleteDays * DAY);
  const nowDate = new Date(now);

  let scanned = 0;
  let deleted = 0;
  while (true) {
    const expired = await prisma.job.findMany({
      where: {
        AND: [
          {
            OR: [
              { completedAt: { lte: completedCutoff } },
              { completedAt: null, createdAt: { lte: incompleteCutoff } },
            ],
          },
          // Never race a live worker lease; it can still write artifacts and
          // stage results for this job.
          { OR: [{ leaseUntil: null }, { leaseUntil: { lte: nowDate } }] },
        ],
      },
      select: {
        id: true,
        sourceKey: true,
        media: { select: { key: true } },
      },
      take: 500,
    });
    scanned += expired.length;
    let batchProgress = false;
    for (const job of expired) {
      const keys = new Set<string>();
      if (job.sourceKey) keys.add(job.sourceKey);
      for (const media of job.media) keys.add(media.key);
      try {
        await storage.deleteMany([...keys]);
      } catch (error) {
        console.error("Retention object deletion failed; retrying next sweep", error);
        continue;
      }
      const result = await prisma.job.deleteMany({ where: { id: job.id } });
      deleted += result.count;
      batchProgress ||= result.count > 0;
    }
    if (expired.length < 500 || !batchProgress) break;
  }

  while (true) {
    const expiredIntents = await prisma.uploadIntent.findMany({
      where: { expiresAt: { lte: nowDate } },
      select: { id: true, tempKey: true, multipartUploadId: true },
      take: 500,
    });
    scanned += expiredIntents.length;
    let batchProgress = false;
    for (const intent of expiredIntents) {
      if (intent.multipartUploadId) {
        try {
          await storage.abortMultipartUpload(
            intent.tempKey,
            intent.multipartUploadId,
          );
        } catch (error) {
          // Preserve the row so a subsequent sweep can retry rather than
          // orphaning an active S3 multipart upload.
          console.error("Retention multipart abort failed; retrying next sweep", error);
          continue;
        }
      }
      try {
        await storage.delete(intent.tempKey);
      } catch (error) {
        console.error("Retention temp deletion failed; retrying next sweep", error);
        continue;
      }
      const result = await prisma.uploadIntent.deleteMany({
        where: { id: intent.id },
      });
      deleted += result.count;
      batchProgress ||= result.count > 0;
    }
    if (expiredIntents.length < 500 || !batchProgress) break;
  }

  await prisma.rateLimitBucket.deleteMany({
    where: { resetAt: { lt: new Date(now - DAY) } },
  });
  await prisma.stripeWebhookEvent.deleteMany({
    where: { processedAt: { lt: new Date(now - 30 * DAY) } },
  });
  await prisma.stripeUsageItem.deleteMany({
    where: {
      status: { in: ["PENDING", "FAILED"] },
      createdAt: { lt: new Date(now - 30 * DAY) },
    },
  });
  const retentionCutoff = new Date(now - 30 * DAY);
  await prisma.webhookDelivery.deleteMany({
    where: { createdAt: { lt: retentionCutoff } },
  });
  await prisma.workspaceInvite.deleteMany({
    where: {
      OR: [
        { expiresAt: { lt: nowDate } },
        { revokedAt: { lt: retentionCutoff } },
      ],
    },
  });
  await prisma.jobShare.deleteMany({
    where: {
      OR: [
        { expiresAt: { lt: nowDate } },
        { revokedAt: { lt: retentionCutoff } },
      ],
    },
  });
  await prisma.apiKey.deleteMany({
    where: { revokedAt: { lt: retentionCutoff } },
  });

  return { scanned, deleted };
}
