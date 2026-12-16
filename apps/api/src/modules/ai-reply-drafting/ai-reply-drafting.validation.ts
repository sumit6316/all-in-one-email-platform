import { z } from "zod";

export const replyToneSchema = z.enum([
  "professional",
  "friendly",
  "concise",
  "formal",
]);

export const createReplyDraftSchema = z
  .object({
    tone: replyToneSchema.default("professional"),
  })
  .strict();

export const draftIdSchema = z.string().uuid();

export const draftListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

export const replyGenerationOutputSchema = z
  .object({
    subject: z
      .string()
      .trim()
      .min(1)
      .max(998)
      .refine((value) => !/[\r\n]/.test(value)),
    bodyText: z.string().trim().min(1).max(12_000).refine((value) => !value.includes("\0")),
    suggestedGreeting: z.string().trim().max(250).nullable(),
    suggestedClosing: z.string().trim().max(250).nullable(),
    usedSourceChunkIds: z.array(z.string().uuid()).max(20),
    explanation: z.string().trim().min(1).max(500),
    warnings: z.array(z.string().trim().min(1).max(250)).max(10),
    requiresHumanInput: z.boolean(),
  })
  .strict();

export type CreateReplyDraftInput = z.infer<typeof createReplyDraftSchema>;
