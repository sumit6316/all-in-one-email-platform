import { z } from "zod";

const timeZoneSchema = z.string().trim().min(1).max(100).refine((value) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}, "Invalid IANA time zone.");

export const followUpStepSchema = z.object({
  delayMinutes: z.number().int().min(15).max(365 * 24 * 60),
}).strict();

export const followUpConditionsSchema = z.object({
  conversationStatuses: z.array(z.enum(["open", "needs_review"])).max(2).optional(),
  intents: z.array(z.enum([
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
  ])).max(12).optional(),
  leadStatuses: z.array(z.enum([
    "new",
    "contacted",
    "replied",
    "interested",
    "unsubscribed",
    "bounced",
  ])).max(6).optional(),
}).strict();

export const followUpBusinessHoursSchema = z.object({
  weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  start: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  end: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
}).strict().refine((value) => value.start < value.end, {
  message: "Business-hours end must be later than start.",
});

export const followUpSequenceSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(4000).optional(),
  maxFollowUps: z.number().int().min(1).max(10),
  steps: z.array(followUpStepSchema).min(1).max(10),
  conditions: followUpConditionsSchema.optional(),
  businessHours: followUpBusinessHoursSchema.optional(),
  timeZoneOverride: timeZoneSchema.optional(),
}).strict().refine((value) => value.maxFollowUps <= value.steps.length, {
  message: "Maximum follow-ups cannot exceed the configured step count.",
});

export const followUpIdSchema = z.string().uuid();

export const followUpSequenceIdSchema = z.string().uuid();

export const followUpListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  status: z.enum([
    "scheduled",
    "queued",
    "processing",
    "awaiting_approval",
    "sending",
    "sent",
    "cancelled",
    "failed",
    "suppressed",
    "retry_pending",
    "submission_unknown",
  ]).optional(),
  conversationId: z.string().uuid().optional(),
}).strict();

export const followUpSequenceListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
}).strict();

export const followUpRescheduleSchema = z.object({
  scheduledFor: z.string().datetime({ offset: true }),
}).strict();

export const followUpTenantSettingsSchema = z.object({
  defaultTimeZone: timeZoneSchema,
}).strict();
