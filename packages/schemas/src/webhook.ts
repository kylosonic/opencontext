import { z } from "zod";
import { DetailLevelSchema, JobStatusSchema } from "./job.js";

export const WEBHOOK_EVENTS = [
  "job.completed",
  "job.partial",
  "job.failed",
] as const;

export const WebhookEventSchema = z.enum(WEBHOOK_EVENTS);
export type WebhookEvent = z.infer<typeof WebhookEventSchema>;

export const WEBHOOK_DELIVERY_STATUSES = [
  "PENDING",
  "DELIVERED",
  "FAILED",
] as const;

export const WebhookDeliveryStatusSchema = z.enum(WEBHOOK_DELIVERY_STATUSES);

export const WebhookEndpointCreateRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    url: z.string().trim().url().max(2_048),
    events: z
      .array(WebhookEventSchema)
      .min(1)
      .max(WEBHOOK_EVENTS.length)
      .superRefine((events, context) => {
        if (new Set(events).size !== events.length) {
          context.addIssue({ code: "custom", message: "Webhook events must be unique" });
        }
      }),
    enabled: z.boolean().default(true),
  })
  .strict();

export type WebhookEndpointCreateRequest = z.infer<
  typeof WebhookEndpointCreateRequestSchema
>;

export const WebhookEndpointUpdateRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    url: z.string().trim().url().max(2_048).optional(),
    events: z
      .array(WebhookEventSchema)
      .min(1)
      .max(WEBHOOK_EVENTS.length)
      .optional(),
    enabled: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one webhook field is required",
  });

export type WebhookEndpointUpdateRequest = z.infer<
  typeof WebhookEndpointUpdateRequestSchema
>;

export const WebhookEndpointSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(80),
  url: z.string().url(),
  secretPrefix: z.string().min(1).max(32),
  events: z.array(WebhookEventSchema).min(1),
  enabled: z.boolean(),
  workspaceId: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type WebhookEndpointSummary = z.infer<typeof WebhookEndpointSchema>;

export const WebhookDeliverySchema = z.object({
  id: z.string().min(1),
  endpointId: z.string().min(1),
  jobId: z.string().nullable(),
  eventType: z.string().min(1),
  status: WebhookDeliveryStatusSchema,
  attempts: z.number().int().nonnegative(),
  lastHttpStatus: z.number().int().nullable(),
  lastError: z.string().nullable(),
  deliveredAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});

export type WebhookDeliverySummary = z.infer<typeof WebhookDeliverySchema>;

export const WebhookJobPayloadSchema = z.object({
  event: WebhookEventSchema,
  jobId: z.string().min(1),
  workspaceId: z.string().nullable(),
  displayName: z.string().min(1),
  status: JobStatusSchema,
  detailLevel: DetailLevelSchema,
  evidenceCount: z.number().int().nonnegative(),
  completedAt: z.string().datetime().nullable(),
  jobUrl: z.string().min(1),
});

export type WebhookJobPayload = z.infer<typeof WebhookJobPayloadSchema>;
