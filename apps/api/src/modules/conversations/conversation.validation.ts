import { z } from "zod";

export const conversationIdSchema = z.string().uuid();

export const conversationListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(1_000_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    q: z.string().trim().max(200).optional(),
    status: z.enum(["open", "closed", "needs_review"]).optional(),
    intent: z.enum([
      "interested",
      "meeting_request",
      "pricing_question",
      "faq",
      "objection",
      "not_now",
      "unsubscribe",
      "bounce",
      "wrong_person",
      "neutral",
      "angry_legal",
      "unknown",
    ]).optional(),
    urgency: z.enum(["low", "normal", "high", "urgent"]).optional(),
    leadId: z.string().uuid().optional(),
    assignedMembershipId: z.string().uuid().optional(),
    humanTakeover: z.enum(["true", "false"]).transform((value) => value === "true").optional(),
    from: z.string().datetime({ offset: true }).transform((value) => new Date(value)).optional(),
    to: z.string().datetime({ offset: true }).transform((value) => new Date(value)).optional(),
    sortBy: z.enum(["updatedAt", "createdAt", "lastInboundAt"]).default("updatedAt"),
    sortOrder: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict()
  .refine(
    (query) => !query.from || !query.to || query.from <= query.to,
    "The from date must be no later than the to date.",
  )
  .transform(({ q, ...query }) => ({
    ...query,
    ...(q ? { search: q } : {}),
  }));

export const conversationMessageQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(1_000_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();

export const conversationStatusUpdateSchema = z
  .object({
    status: z.enum(["open", "closed", "needs_review"]),
  })
  .strict();

export const conversationAssignmentSchema = z
  .object({
    membershipId: z.string().uuid().nullable(),
  })
  .strict();
