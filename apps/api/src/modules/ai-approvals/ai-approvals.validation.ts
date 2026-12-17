import { z } from "zod";

export const approvalIdSchema = z.string().uuid();

export const approvalListQuerySchema = z
  .object({
    status: z.enum(["pending", "approved", "rejected", "cancelled", "expired"]).optional(),
    conversationId: z.string().uuid().optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

export const requestChangesSchema = z
  .object({
    subject: z.string().trim().min(1).max(998).refine((value) => !/[\r\n]/.test(value)),
    bodyText: z.string().trim().min(1).max(12_000).refine((value) => !value.includes("\0")),
  })
  .strict();
