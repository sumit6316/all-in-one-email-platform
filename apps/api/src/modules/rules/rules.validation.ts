import { z } from "zod";

const intentValues = [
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
] as const;

const categoryValues = [
  "company_intro",
  "pricing_policy",
  "booking_link",
  "tone_guidelines",
  "other",
] as const;

export const companyFactSchema = z.object({
  id: z.string().trim().min(1).max(100),
  title: z.string().trim().min(1).max(200),
  category: z.enum(categoryValues),
  content: z.string().trim().min(1).max(500_000),
  approved: z.boolean(),
  updatedAt: z.string().datetime({ offset: true }),
}).strict();

export const intentRuleSchema = z.object({
  intent: z.enum(intentValues),
  label: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(4000),
  mode: z.enum(["human_approval", "autopilot", "human_escalation_required"]),
  locked: z.boolean(),
  reason: z.string().trim().max(4000).optional(),
}).strict();

export const agentRulesSchema = z.object({
  companyFacts: z.array(companyFactSchema).max(100),
  intentRules: z.array(intentRuleSchema).length(intentValues.length),
  updatedAt: z.string().datetime({ offset: true }),
}).strict().superRefine((value, context) => {
  const factIds = new Set<string>();
  for (const [index, fact] of value.companyFacts.entries()) {
    if (factIds.has(fact.id)) {
      context.addIssue({
        code: "custom",
        path: ["companyFacts", index, "id"],
        message: "Company fact IDs must be unique.",
      });
    }
    factIds.add(fact.id);
  }

  const intents = new Set<string>();
  for (const [index, rule] of value.intentRules.entries()) {
    if (intents.has(rule.intent)) {
      context.addIssue({
        code: "custom",
        path: ["intentRules", index, "intent"],
        message: "Intent rules must not contain duplicates.",
      });
    }
    intents.add(rule.intent);
  }
  if (intentValues.some((intent) => !intents.has(intent))) {
    context.addIssue({
      code: "custom",
      path: ["intentRules"],
      message: "Provide exactly one rule for every supported intent.",
    });
  }
});

export type AgentRulesInput = z.infer<typeof agentRulesSchema>;
