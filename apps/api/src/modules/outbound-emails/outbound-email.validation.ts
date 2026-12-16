import { z } from "zod";

export const outboundMessageIdSchema = z.string().uuid();

export const outboundListQuerySchema = z
  .object({
    status: z
      .enum([
        "draft",
        "pending_approval",
        "approved",
        "blocked",
        "sending",
        "submission_unknown",
        "retry_pending",
        "provider_submitted",
        "delivered",
        "failed",
        "cancelled",
      ])
      .optional(),
    conversationId: z.string().uuid().optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

export const emptyOutboundBodySchema = z.object({}).strict();
