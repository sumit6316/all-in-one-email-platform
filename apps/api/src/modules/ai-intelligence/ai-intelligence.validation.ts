import { z } from "zod";

export const intelligenceIntentSchema = z.enum([
  "meeting_request",
  "faq",
  "objection",
  "angry_legal",
  "unknown",
]);

export const intelligenceClassificationSchema = z
  .object({
    intent: intelligenceIntentSchema,
    sentiment: z.enum(["positive", "neutral", "negative", "mixed"]),
    urgency: z.enum(["low", "medium", "high", "critical"]),
    leadIntent: z.enum(["high", "medium", "low", "not_applicable"]),
    entities: z
      .array(
        z
          .object({
            type: z.enum([
              "person",
              "organization",
              "email",
              "phone",
              "date",
              "deadline",
              "meeting_preference",
              "product_service",
              "customer_requirement",
            ]),
            value: z.string().trim().min(1).max(250),
            evidence: z.string().trim().min(1).max(500),
          })
          .strict(),
      )
      .max(40),
    escalationRequired: z.boolean(),
    escalationReason: z.string().trim().min(1).max(500).nullable(),
    confidence: z.number().finite().min(0).max(1),
    explanation: z.string().trim().min(1).max(500),
  })
  .strict()
  .refine(
    (result) => !result.escalationRequired || result.escalationReason !== null,
    "An escalation reason is required when escalation is requested.",
  );

export const persistedResultMetadataSchema = z
  .object({
    provider: z.literal("gemini"),
    model: z.string().min(1).max(200),
    promptVersion: z.string().min(1).max(100),
    analyzedAt: z.string().datetime(),
    fallback: z.boolean(),
  })
  .passthrough();

export const analysisIdSchema = z.string().uuid();

export const intelligenceHistoryQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

export type ValidatedIntelligenceClassification = z.infer<
  typeof intelligenceClassificationSchema
>;
