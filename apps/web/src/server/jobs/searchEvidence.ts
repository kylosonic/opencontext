import type { Prisma } from "@prisma/client";
import type {
  EvidenceSearchHit,
  SearchEvidenceQuery,
} from "@kylosonic/opencontext-schemas";
import type { JobStatus } from "@prisma/client";
import { prisma } from "@/server/db/prisma";

const EVIDENCE_SOURCES = ["job", "transcript", "ocr", "visual"] as const;
type EvidenceCursorSource = (typeof EVIDENCE_SOURCES)[number];

export interface EvidenceSearchCursor {
  createdAt: string;
  sourceType: EvidenceCursorSource;
  evidenceId: string;
}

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

export function encodeEvidenceSearchCursor(
  cursor: EvidenceSearchCursor,
): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

export function decodeEvidenceSearchCursor(
  cursor?: string,
): EvidenceSearchCursor | null {
  if (!cursor) return null;
  try {
    const decoded = Buffer.from(cursor, "base64url").toString("utf8");
    const parsed = JSON.parse(decoded) as Partial<EvidenceSearchCursor>;
    if (
      typeof parsed.createdAt !== "string" ||
      typeof parsed.sourceType !== "string" ||
      typeof parsed.evidenceId !== "string" ||
      !(EVIDENCE_SOURCES as readonly string[]).includes(parsed.sourceType) ||
      parsed.evidenceId.length === 0 ||
      parsed.evidenceId.length > 160 ||
      !Number.isFinite(Date.parse(parsed.createdAt)) ||
      new Date(parsed.createdAt).toISOString() !== parsed.createdAt
    ) {
      return null;
    }
    return parsed as EvidenceSearchCursor;
  } catch {
    return null;
  }
}

function cursorForSource(
  cursor: EvidenceSearchCursor | null,
  sourceType: EvidenceCursorSource,
) {
  if (!cursor) return {};
  const createdAt = new Date(cursor.createdAt);
  const sourceAfterCursor = sourceType.localeCompare(cursor.sourceType) < 0;
  const sameSource = sourceType === cursor.sourceType;
  return {
    OR: [
      { createdAt: { lt: createdAt } },
      ...(sourceAfterCursor ? [{ createdAt }] : []),
      ...(sameSource
        ? [
            {
              createdAt,
              id: {
                lt:
                  sourceType === "job"
                    ? cursor.evidenceId.replace(/^job:/, "")
                    : cursor.evidenceId,
              },
            },
          ]
        : []),
    ],
  };
}

interface SearchJobContext {
  id: string;
  displayName: string;
  workspaceId: string | null;
  status: JobStatus;
  workspace: { name: string } | null;
}

interface SearchJobRow extends SearchJobContext {
  createdAt: Date;
}

interface SearchSegmentRow {
  id: string;
  text: string;
  start: number;
  createdAt: Date;
  job: SearchJobContext;
}

interface SearchOcrRow {
  id: string;
  text: string;
  timestampSec: number;
  createdAt: Date;
  job: SearchJobContext;
}

interface SearchVisualRow {
  id: string;
  sceneTitle: string | null;
  visualDescription: string | null;
  visibleText: unknown;
  visibleTextSearch: string;
  timestampSec: number;
  certainty: EvidenceSearchHit["certainty"];
  createdAt: Date;
  job: SearchJobContext;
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
      workspace: { members: { some: { userId } } },
    };
  }
  return {
    status,
    OR: [
      { userId, workspaceId: null },
      { workspace: { members: { some: { userId } } } },
    ],
  };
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
    visibleTextSearch: string;
  },
  query: string,
): string {
  const candidate = [
    observation.sceneTitle,
    observation.visualDescription,
    observation.visibleTextSearch,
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
  const cursor = decodeEvidenceSearchCursor(input.cursor);
  if (input.cursor && cursor === null) return { kind: "INVALID_CURSOR" };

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
  const take = input.limit + 1;
  const wantTranscript = input.source === "all" || input.source === "transcript";
  const wantOcr = input.source === "all" || input.source === "ocr";
  const wantVisual = input.source === "all" || input.source === "visual";
  const wantJobs = input.source === "all";
  const textQuery = insensitive(input.q);

  const jobsPromise: Promise<SearchJobRow[]> = wantJobs
    ? prisma.job.findMany({
          where: {
            ...jobWhere,
            displayName: textQuery,
            ...cursorForSource(cursor, "job"),
          },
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
    : Promise.resolve([]);
  const segmentsPromise: Promise<SearchSegmentRow[]> = wantTranscript
    ? prisma.transcriptSegment.findMany({
          where: {
            text: textQuery,
            job: jobWhere,
            ...cursorForSource(cursor, "transcript"),
          },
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
    : Promise.resolve([]);
  const ocrPromise: Promise<SearchOcrRow[]> = wantOcr
    ? prisma.ocrObservation.findMany({
          where: {
            text: textQuery,
            job: jobWhere,
            ...cursorForSource(cursor, "ocr"),
          },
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
    : Promise.resolve([]);
  const visualPromise: Promise<SearchVisualRow[]> = wantVisual
    ? prisma.visualObservation.findMany({
          where: {
            job: jobWhere,
            ...cursorForSource(cursor, "visual"),
            OR: [
              { sceneTitle: textQuery },
              { visualDescription: textQuery },
              { visibleTextSearch: textQuery },
            ],
          },
          select: {
            id: true,
            sceneTitle: true,
            visualDescription: true,
            visibleText: true,
            visibleTextSearch: true,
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
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take,
      })
    : Promise.resolve([]);
  const [jobs, segments, ocrRows, visualRows] = await Promise.all([
    jobsPromise,
    segmentsPromise,
    ocrPromise,
    visualPromise,
  ]);

  const visualHits = visualRows.map((row): EvidenceSearchHit => ({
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
  }));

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

  const page = hits.slice(0, input.limit);
  const last = page[page.length - 1];
  return {
    kind: "OK",
    hits: page,
    nextCursor:
      hits.length > input.limit && last
        ? encodeEvidenceSearchCursor({
            createdAt: last.createdAt,
            sourceType: last.sourceType,
            evidenceId: last.evidenceId,
          })
        : null,
  };
}
