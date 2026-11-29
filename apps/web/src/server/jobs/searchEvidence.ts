import { Prisma } from "@prisma/client";
import type {
  EvidenceSearchHit,
  SearchEvidenceQuery,
} from "@kylosonic/opencontext-schemas";
import { prisma } from "@/server/db/prisma";

const MAX_CURSOR_OFFSET = 10_000;

function isPostgres(): boolean {
  return /^postgres(?:ql)?:/i.test(process.env.DATABASE_URL?.trim() ?? "");
}

function insensitive(q: string): { contains: string; mode?: "insensitive" } {
  return isPostgres() ? { contains: q, mode: "insensitive" } : { contains: q };
}

function compactWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function evidenceSnippet(text: string, query: string): string {
  const compact = compactWhitespace(text);
  const index = compact.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
  if (compact.length <= 280) return compact.slice(0, 500) || query;
  const start = Math.max(0, (index < 0 ? 0 : index) - 90);
  const end = Math.min(compact.length, start + 280);
  return `${start > 0 ? "…" : ""}${compact.slice(start, end)}${end < compact.length ? "…" : ""}`;
}

export function encodeEvidenceSearchCursor(offset: number): string {
  return Buffer.from(`opencontext-search:${offset}`, "utf8").toString("base64url");
}

export function decodeEvidenceSearchCursor(cursor?: string): number | null {
  if (!cursor) return 0;
  try {
    const decoded = Buffer.from(cursor, "base64url").toString("utf8");
    const match = /^opencontext-search:(\d{1,5})$/.exec(decoded);
    if (!match) return null;
    const offset = Number(match[1]);
    return Number.isSafeInteger(offset) && offset >= 0 && offset <= MAX_CURSOR_OFFSET
      ? offset
      : null;
  } catch {
    return null;
  }
}

function accessibleJobWhere(
  userId: string,
  workspaceId?: string,
): Prisma.JobWhereInput {
  const status: Prisma.JobWhereInput["status"] = { in: ["COMPLETED", "PARTIAL"] };
  if (workspaceId === "personal") {
    return { status, userId, workspaceId: null };
  }
  if (workspaceId) {
    return {
      status,
      workspaceId,
      OR: [{ userId }, { workspace: { members: { some: { userId } } } }],
    };
  }
  return {
    status,
    OR: [
      { userId, workspaceId: null },
      { workspace: { members: { some: { userId } } } },
      { userId, workspaceId: { not: null } },
    ],
  };
}

function accessibleVisualScopeSql(userId: string, workspaceId?: string): Prisma.Sql {
  if (workspaceId === "personal") {
    return Prisma.sql`j."workspaceId" IS NULL AND j."userId" = ${userId}`;
  }
  if (workspaceId) {
    return Prisma.sql`
      j."workspaceId" = ${workspaceId}
      AND (
        j."userId" = ${userId}
        OR EXISTS (
          SELECT 1 FROM "WorkspaceMember" wm
          WHERE wm."workspaceId" = j."workspaceId" AND wm."userId" = ${userId}
        )
      )
    `;
  }
  return Prisma.sql`
    (
      (j."workspaceId" IS NULL AND j."userId" = ${userId})
      OR (
        j."workspaceId" IS NOT NULL
        AND (
          j."userId" = ${userId}
          OR EXISTS (
            SELECT 1 FROM "WorkspaceMember" wm
            WHERE wm."workspaceId" = j."workspaceId" AND wm."userId" = ${userId}
          )
        )
      )
    )
  `;
}

function likePattern(query: string): string {
  return `%${query.toLowerCase().replace(/[!%_]/g, (character) => `!${character}`)}%`;
}

async function visualSearchIds(
  userId: string,
  query: string,
  workspaceId: string | undefined,
  take: number,
): Promise<string[]> {
  const pattern = likePattern(query);
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT v."id" AS id
    FROM "VisualObservation" v
    INNER JOIN "Job" j ON j."id" = v."jobId"
    WHERE j."status" IN ('COMPLETED', 'PARTIAL')
      AND ${accessibleVisualScopeSql(userId, workspaceId)}
      AND (
        LOWER(COALESCE(v."sceneTitle", '')) LIKE ${pattern} ESCAPE '!'
        OR LOWER(COALESCE(v."visualDescription", '')) LIKE ${pattern} ESCAPE '!'
        OR LOWER(CAST(v."visibleText" AS TEXT)) LIKE ${pattern} ESCAPE '!'
      )
    ORDER BY v."createdAt" DESC, v."id" DESC
    LIMIT ${take}
  `);
  return rows.map((row) => row.id);
}

function compareHits(left: EvidenceSearchHit, right: EvidenceSearchHit): number {
  const byDate = right.createdAt.localeCompare(left.createdAt);
  if (byDate !== 0) return byDate;
  const bySource = right.sourceType.localeCompare(left.sourceType);
  if (bySource !== 0) return bySource;
  return right.evidenceId.localeCompare(left.evidenceId);
}

function visualMatchingText(
  observation: {
    sceneTitle: string | null;
    visualDescription: string | null;
    visibleText: unknown;
  },
  query: string,
): string {
  const candidate = [
    observation.sceneTitle,
    observation.visualDescription,
    ...(Array.isArray(observation.visibleText)
      ? observation.visibleText.filter((item): item is string => typeof item === "string")
      : []),
  ].find((value) => value?.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  return candidate ?? observation.sceneTitle ?? observation.visualDescription ?? "Visual evidence";
}

export type SearchEvidenceResult =
  | { kind: "INVALID_CURSOR" }
  | { kind: "NOT_FOUND" }
  | {
      kind: "OK";
      hits: EvidenceSearchHit[];
      nextCursor: string | null;
    };

export async function searchEvidence(
  userId: string,
  input: SearchEvidenceQuery,
): Promise<SearchEvidenceResult> {
  const offset = decodeEvidenceSearchCursor(input.cursor);
  if (offset === null) return { kind: "INVALID_CURSOR" };

  if (input.workspaceId && input.workspaceId !== "personal") {
    const membership = await prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: { workspaceId: input.workspaceId, userId },
      },
      select: { userId: true },
    });
    if (!membership) return { kind: "NOT_FOUND" };
  }

  const jobWhere = accessibleJobWhere(userId, input.workspaceId);
  const take = offset + input.limit + 1;
  const wantTranscript = input.source === "all" || input.source === "transcript";
  const wantOcr = input.source === "all" || input.source === "ocr";
  const wantVisual = input.source === "all" || input.source === "visual";
  const wantJobs = input.source === "all";
  const textQuery = insensitive(input.q);

  const [jobs, segments, ocrRows, visualIds] = await Promise.all([
    wantJobs
      ? prisma.job.findMany({
          where: { ...jobWhere, displayName: textQuery },
          select: {
            id: true,
            displayName: true,
            workspaceId: true,
            status: true,
            createdAt: true,
            workspace: { select: { name: true } },
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take,
        })
      : Promise.resolve([]),
    wantTranscript
      ? prisma.transcriptSegment.findMany({
          where: { text: textQuery, job: jobWhere },
          select: {
            id: true,
            text: true,
            start: true,
            createdAt: true,
            job: {
              select: {
                id: true,
                displayName: true,
                workspaceId: true,
                status: true,
                workspace: { select: { name: true } },
              },
            },
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take,
        })
      : Promise.resolve([]),
    wantOcr
      ? prisma.ocrObservation.findMany({
          where: { text: textQuery, job: jobWhere },
          select: {
            id: true,
            text: true,
            timestampSec: true,
            createdAt: true,
            job: {
              select: {
                id: true,
                displayName: true,
                workspaceId: true,
                status: true,
                workspace: { select: { name: true } },
              },
            },
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take,
        })
      : Promise.resolve([]),
    wantVisual
      ? visualSearchIds(userId, input.q, input.workspaceId, take)
      : Promise.resolve([]),
  ]);

  const visualRows = visualIds.length
    ? await prisma.visualObservation.findMany({
        where: { id: { in: visualIds } },
        select: {
          id: true,
          sceneTitle: true,
          visualDescription: true,
          visibleText: true,
          timestampSec: true,
          certainty: true,
          createdAt: true,
          job: {
            select: {
              id: true,
              displayName: true,
              workspaceId: true,
              status: true,
              workspace: { select: { name: true } },
            },
          },
        },
      })
    : [];
  const visualById = new Map(visualRows.map((row) => [row.id, row]));
  const visualHits = visualIds.flatMap((id): EvidenceSearchHit[] => {
    const row = visualById.get(id);
    if (!row) return [];
    return [{
      jobId: row.job.id,
      jobDisplayName: row.job.displayName,
      workspaceId: row.job.workspaceId,
      workspaceName: row.job.workspace?.name ?? null,
      jobStatus: row.job.status,
      sourceType: "visual",
      evidenceId: row.id,
      timestampSec: row.timestampSec,
      snippet: evidenceSnippet(visualMatchingText(row, input.q), input.q),
      certainty: row.certainty,
      createdAt: row.createdAt.toISOString(),
    }];
  });

  const hits: EvidenceSearchHit[] = [
    ...jobs.map((job): EvidenceSearchHit => ({
      jobId: job.id,
      jobDisplayName: job.displayName,
      workspaceId: job.workspaceId,
      workspaceName: job.workspace?.name ?? null,
      jobStatus: job.status,
      sourceType: "job",
      evidenceId: `job:${job.id}`,
      timestampSec: null,
      snippet: evidenceSnippet(job.displayName, input.q),
      certainty: "OBSERVED",
      createdAt: job.createdAt.toISOString(),
    })),
    ...segments.map((segment): EvidenceSearchHit => ({
      jobId: segment.job.id,
      jobDisplayName: segment.job.displayName,
      workspaceId: segment.job.workspaceId,
      workspaceName: segment.job.workspace?.name ?? null,
      jobStatus: segment.job.status,
      sourceType: "transcript",
      evidenceId: segment.id,
      timestampSec: segment.start,
      snippet: evidenceSnippet(segment.text, input.q),
      certainty: "OBSERVED",
      createdAt: segment.createdAt.toISOString(),
    })),
    ...ocrRows.map((row): EvidenceSearchHit => ({
      jobId: row.job.id,
      jobDisplayName: row.job.displayName,
      workspaceId: row.job.workspaceId,
      workspaceName: row.job.workspace?.name ?? null,
      jobStatus: row.job.status,
      sourceType: "ocr",
      evidenceId: row.id,
      timestampSec: row.timestampSec,
      snippet: evidenceSnippet(row.text, input.q),
      certainty: "OBSERVED",
      createdAt: row.createdAt.toISOString(),
    })),
    ...visualHits,
  ].sort(compareHits);

  return {
    kind: "OK",
    hits: hits.slice(offset, offset + input.limit),
    nextCursor:
      hits.length > offset + input.limit
        ? encodeEvidenceSearchCursor(offset + input.limit)
        : null,
  };
}
