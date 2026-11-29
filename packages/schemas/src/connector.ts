import { z } from "zod";

export const CONNECTOR_PROVIDERS = ["GITHUB", "LINEAR", "SLACK"] as const;
export const ConnectorProviderSchema = z.enum(CONNECTOR_PROVIDERS);
export type ConnectorProvider = z.infer<typeof ConnectorProviderSchema>;

const RepositorySchema = z
  .string()
  .trim()
  .min(3)
  .max(200)
  .regex(
    /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/,
    "Repository must use owner/repo format",
  );

const TokenSchema = z.string().trim().min(20).max(1000);

export const GitHubConnectorInputSchema = z
  .object({
    provider: z.literal("GITHUB"),
    repo: RepositorySchema,
    defaultIssueNumber: z.number().int().positive().max(2_147_483_647).optional(),
    token: TokenSchema,
  })
  .strict();

export const LinearConnectorInputSchema = z
  .object({
    provider: z.literal("LINEAR"),
    teamId: z.string().uuid(),
    token: TokenSchema,
  })
  .strict();

export const ConnectorConfigInputSchema = z.discriminatedUnion("provider", [
  GitHubConnectorInputSchema,
  LinearConnectorInputSchema,
]);

export type ConnectorConfigInput = z.infer<typeof ConnectorConfigInputSchema>;

export const ConnectorSummarySchema = z.object({
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  provider: ConnectorProviderSchema,
  config: z.record(z.string(), z.unknown()),
  secretPrefix: z.string().min(1).max(24),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type ConnectorSummary = z.infer<typeof ConnectorSummarySchema>;

export const GitHubConnectorActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("prefill") }).strict(),
  z.object({ action: z.literal("create_issue") }).strict(),
  z
    .object({
      action: z.literal("comment_pull_request"),
      pullRequestNumber: z.number().int().positive().max(2_147_483_647),
    })
    .strict(),
]);

export type GitHubConnectorAction = z.infer<typeof GitHubConnectorActionSchema>;

export const ConnectorExportResponseSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("created"),
    provider: z.enum(["GITHUB", "LINEAR"]),
    url: z.string().url(),
    externalId: z.string().min(1),
  }),
  z.object({
    kind: z.literal("prefill"),
    url: z.string().url().nullable(),
    brief: z.string().min(1).max(50_000),
  }),
]);

export type ConnectorExportResponse = z.infer<typeof ConnectorExportResponseSchema>;
