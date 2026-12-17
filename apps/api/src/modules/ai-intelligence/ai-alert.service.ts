import { Prisma, type ConversationUrgency, type IntentCategory } from "../../generated/prisma/client.ts";

export type IntelligenceUrgency = "low" | "medium" | "high" | "critical";

export function toConversationUrgency(
  urgency: IntelligenceUrgency,
): ConversationUrgency {
  if (urgency === "critical") return "urgent";
  if (urgency === "medium") return "normal";
  return urgency;
}

export async function createAiReviewAlert(
  transaction: Prisma.TransactionClient,
  input: {
    tenantId: string;
    conversationId: string;
    leadId: string | null;
    intent: IntentCategory;
    confidence: number;
    urgency: ConversationUrgency;
    receivedAt: Date;
    now: Date;
    takeoverActive: boolean;
    takeoverOwnerMembershipId: string | null;
    source: "ai_escalation" | "automation_rule";
  },
): Promise<{ id: string; created: boolean }> {
  const lockKey = [
    input.tenantId,
    input.conversationId,
    input.intent,
    input.receivedAt.toISOString(),
  ].join(":");
  await transaction.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))
  `;

  const existing = await transaction.alert.findFirst({
    where: {
      tenantId: input.tenantId,
      conversationId: input.conversationId,
      intent: input.intent,
      receivedAt: input.receivedAt,
      status: { in: ["pending", "taken_over"] },
    },
    select: { id: true },
  });
  if (existing) return { id: existing.id, created: false };

  const alert = await transaction.alert.create({
    data: {
      tenantId: input.tenantId,
      conversationId: input.conversationId,
      leadId: input.leadId,
      status: input.takeoverActive ? "taken_over" : "pending",
      intent: input.intent,
      confidence: new Prisma.Decimal(input.confidence),
      urgency: input.urgency,
      reason: input.source === "ai_escalation"
        ? "AI analysis requires human review."
        : "Automation rule requested human review.",
      receivedAt: input.receivedAt,
      ...(input.takeoverActive
        ? {
            resolvedAt: input.now,
            resolvedByMembershipId: input.takeoverOwnerMembershipId,
          }
        : {}),
    },
    select: { id: true },
  });
  return { id: alert.id, created: true };
}
