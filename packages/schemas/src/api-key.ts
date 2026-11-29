import { z } from "zod";

/** Capabilities that can be granted to a personal or workspace API key. */
export const API_KEY_SCOPES = [
  "jobs:read",
  "jobs:write",
  "uploads:write",
  "exports:read",
  "usage:read",
] as const;

export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export const ApiKeyScopeSchema = z.enum(API_KEY_SCOPES);

export const ApiKeyCreateRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    scopes: z
      .array(ApiKeyScopeSchema)
      .min(1)
      .max(API_KEY_SCOPES.length)
      .superRefine((scopes, context) => {
        if (new Set(scopes).size !== scopes.length) {
          context.addIssue({
            code: "custom",
            message: "API-key scopes must be unique",
          });
        }
      }),
    expiresAt: z.iso.datetime().optional(),
  })
  .strict();

export type ApiKeyCreateRequest = z.infer<typeof ApiKeyCreateRequestSchema>;

export const ApiKeySummarySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(80),
  prefix: z.string().min(1).max(32),
  scopes: z.array(ApiKeyScopeSchema).max(API_KEY_SCOPES.length),
  workspaceId: z.string().nullable(),
  expiresAt: z.string().datetime().nullable(),
  lastUsedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});

export type ApiKeySummary = z.infer<typeof ApiKeySummarySchema>;

export const ApiKeyCreateResponseSchema = z.object({
  apiKey: ApiKeySummarySchema,
  token: z.string().min(1),
});

export type ApiKeyCreateResponse = z.infer<typeof ApiKeyCreateResponseSchema>;
