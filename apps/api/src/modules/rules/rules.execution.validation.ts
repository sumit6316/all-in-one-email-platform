import { z } from "zod";
import type { AutomationEvent } from "./rules.execution.types.ts";

const uuidSchema = z.string().uuid();
const dateTimeSchema = z.string().datetime({ offset: true });

const inboundMessageReceivedSchema = z.object({
  version: z.literal(1),
  type: z.literal("inbound_message.received"),
  tenantId: uuidSchema,
  sourceEventId: uuidSchema,
  messageId: uuidSchema,
  conversationId: uuidSchema,
  occurredAt: dateTimeSchema,
  message: z.object({
    receivedAt: dateTimeSchema,
    hasSubject: z.boolean(),
  }).strict(),
  conversation: z.object({
    hasLead: z.boolean(),
  }).strict(),
}).strict();

const aiIntelligenceCompletedSchema = z.object({
  version: z.literal(1),
  type: z.literal("ai_intelligence.completed"),
  tenantId: uuidSchema,
  sourceEventId: uuidSchema,
  analysisId: uuidSchema,
  messageId: uuidSchema,
  conversationId: uuidSchema,
  occurredAt: dateTimeSchema,
  messageReceivedAt: dateTimeSchema,
  analysis: z.object({
    intent: z.enum(["meeting_request", "faq", "objection", "angry_legal", "unknown"]),
    urgency: z.enum(["low", "medium", "high", "critical"]),
    confidence: z.number().min(0).max(1),
    escalationRequired: z.boolean(),
    fallback: z.boolean(),
  }).strict(),
}).strict();

const inboundConditionSchema = z.discriminatedUnion("field", [
  z.object({
    field: z.literal("message.hasSubject"),
    operator: z.literal("equals"),
    value: z.boolean(),
  }).strict(),
  z.object({
    field: z.literal("conversation.hasLead"),
    operator: z.literal("equals"),
    value: z.boolean(),
  }).strict(),
  z.object({
    field: z.literal("message.receivedAt"),
    operator: z.enum(["before", "after"]),
    value: dateTimeSchema,
  }).strict(),
]);

const aiConditionSchema = z.discriminatedUnion("field", [
  z.object({
    field: z.literal("analysis.intent"),
    operator: z.literal("equals"),
    value: z.enum(["meeting_request", "faq", "objection", "angry_legal", "unknown"]),
  }).strict(),
  z.object({
    field: z.literal("analysis.urgency"),
    operator: z.literal("equals"),
    value: z.enum(["low", "medium", "high", "critical"]),
  }).strict(),
  z.object({
    field: z.literal("analysis.escalationRequired"),
    operator: z.literal("equals"),
    value: z.boolean(),
  }).strict(),
  z.object({
    field: z.literal("analysis.fallback"),
    operator: z.literal("equals"),
    value: z.boolean(),
  }).strict(),
  z.object({
    field: z.literal("analysis.confidence"),
    operator: z.enum(["gte", "lte"]),
    value: z.number().min(0).max(1),
  }).strict(),
]);

const inboundConditionsSchema = z.object({
  version: z.literal(1),
  all: z.array(inboundConditionSchema).min(1).max(20),
}).strict();

const aiConditionsSchema = z.object({
  version: z.literal(1),
  all: z.array(aiConditionSchema).min(1).max(20),
}).strict();

const actionSchema = z.object({
  type: z.literal("create_review_alert"),
}).strict();

const actionsSchema = z.object({
  version: z.literal(1),
  actions: z.array(actionSchema).length(1),
}).strict();

export type InboundAutomationConditions = z.infer<typeof inboundConditionsSchema>;
export type AiAutomationConditions = z.infer<typeof aiConditionsSchema>;
export type AutomationConditions =
  | InboundAutomationConditions
  | AiAutomationConditions;
export type AutomationActions = z.infer<typeof actionsSchema>;

export class AutomationEventValidationError extends Error {
  readonly safeErrorCode: string;

  constructor(safeErrorCode = "automation_event_invalid") {
    super("Automation event payload is invalid.");
    this.name = "AutomationEventValidationError";
    this.safeErrorCode = safeErrorCode;
  }
}

export function parseAutomationEvent(
  triggerType: string,
  tenantId: string,
  sourceEventId: string,
  payload: unknown,
): AutomationEvent {
  let event: AutomationEvent;
  try {
    if (triggerType === "inbound_message.received") {
      event = inboundMessageReceivedSchema.parse(payload);
    } else if (triggerType === "ai_intelligence.completed") {
      event = aiIntelligenceCompletedSchema.parse(payload);
    } else {
      throw new AutomationEventValidationError("automation_trigger_unsupported");
    }
  } catch (error) {
    if (error instanceof AutomationEventValidationError) throw error;
    throw new AutomationEventValidationError();
  }

  if (
    event.tenantId !== tenantId ||
    event.sourceEventId !== sourceEventId ||
    event.type !== triggerType ||
    (event.type === "inbound_message.received" &&
      event.sourceEventId !== event.messageId) ||
    (event.type === "ai_intelligence.completed" &&
      event.sourceEventId !== event.analysisId)
  ) {
    throw new AutomationEventValidationError("automation_event_scope_mismatch");
  }
  return event;
}

export function parseAutomationRuleConfiguration(
  triggerType: string,
  conditions: unknown,
  actions: unknown,
): { conditions: AutomationConditions; actions: AutomationActions } {
  let parsedConditions: AutomationConditions;
  if (triggerType === "inbound_message.received") {
    parsedConditions = inboundConditionsSchema.parse(conditions);
  } else if (triggerType === "ai_intelligence.completed") {
    parsedConditions = aiConditionsSchema.parse(conditions);
  } else {
    throw new Error("Automation trigger is not registered.");
  }

  return {
    conditions: parsedConditions,
    actions: actionsSchema.parse(actions),
  };
}

