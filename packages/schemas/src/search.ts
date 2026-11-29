import { z } from "zod";
import { CertaintySchema } from "./observation.js";
import { JobStatusSchema } from "./job.js";

export const EVIDENCE_SEARCH_SOURCES = [
  "all",
  "transcript",
  "ocr",
  "visual",
] as const;

export const EvidenceSearchSourceSchema = z.enum(EVIDENCE_SEARCH_SOURCES);
export type EvidenceSearchSource = z.infer<typeof EvidenceSearchSourceSchema>;

export const EVIDENCE_HIT_SOURCES = [
  "job",
  "transcript",
  "ocr",
  "visual",
] as const;

export const EvidenceHitSourceSchema = z.enum(EVIDENCE_HIT_SOURCES);
export type EvidenceHitSource = z.infer<typeof EvidenceHitSourceSchema>;

export const SearchEvidenceQuerySchema = z.object({
  q: z.string().trim().min(2).max(200),
  workspaceId: z.string().trim().min(1).max(128).optional(),
  source: EvidenceSearchSourceSchema.default("all"),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().trim().max(100).optional(),
});

export type SearchEvidenceQuery = z.infer<typeof SearchEvidenceQuerySchema>;

export const EvidenceSearchHitSchema = z.object({
  jobId: z.string().min(1),
  jobDisplayName: z.string().min(1),
  workspaceId: z.string().nullable(),
  workspaceName: z.string().nullable(),
  jobStatus: JobStatusSchema,
  sourceType: EvidenceHitSourceSchema,
  evidenceId: z.string().min(1),
  timestampSec: z.number().finite().nonnegative().nullable(),
  snippet: z.string().min(1).max(500),
  certainty: CertaintySchema.nullable(),
  createdAt: z.string().datetime(),
});

export type EvidenceSearchHit = z.infer<typeof EvidenceSearchHitSchema>;

export const EvidenceSearchResponseSchema = z.object({
  hits: z.array(EvidenceSearchHitSchema).max(50),
  nextCursor: z.string().nullable(),
});

export type EvidenceSearchResponse = z.infer<typeof EvidenceSearchResponseSchema>;
