import { Prisma } from "../../generated/prisma/client.ts";
import {
  createAiReviewAlert,
  toConversationUrgency,
} from "../ai-intelligence/ai-alert.service.ts";
import type { AutomationAction, AutomationEvent } from "./rules.execution.types.ts";

export interface AutomationActionResult {
  status: "succeeded" | "blocked";
  safeErrorCode: string | null;
  resultMetadata: Prisma.InputJsonObject;
  conversationId: string | null;
}

export async function executeAutomationAction(
  transaction: Prisma.TransactionClient,
  input: {
    tenantId: string;
    event: AutomationEvent;
    action: AutomationAction;
    now: Date;
  },
): Promise<AutomationActionResult> {
  if (input.action.type !== "create_review_alert") {
    return {
      status: "blocked",
      safeErrorCode: "automation_action_unsupported",
      resultMetadata: {},
      conversationId: null,
    };
  }

  const lockedConversations = await transaction.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM "Conversation"
    WHERE "tenantId" = ${input.tenantId}::uuid
      AND "id" = ${input.event.conversationId}::uuid
    FOR UPDATE
  `;
  if (lockedConversations.length !== 1) {
    return {
      status: "blocked",
      safeErrorCode: "automation_conversation_not_found",
      resultMetadata: {},
      conversationId: null,
    };
  }

  const conversation = await transaction.conversation.findFirst({
    where: {
      id: input.event.conversationId,
      tenantId: input.tenantId,
    },
    select: { id: true, leadId: true, humanTakeover: true },
  });
  if (!conversation) {
    return {
      status: "blocked",
      safeErrorCode: "automation_conversation_not_found",
      resultMetadata: {},
      conversationId: null,
    };
  }

  const activeTakeover = await transaction.humanTakeover.findFirst({
    where: {
      tenantId: input.tenantId,
      conversationId: conversation.id,
      status: "active",
    },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    select: { ownerMembershipId: true },
  });
  const takeoverActive = conversation.humanTakeover || activeTakeover !== null;
  const alertAttributes = input.event.type === "ai_intelligence.completed"
    ? {
        intent: input.event.analysis.intent,
        urgency: toConversationUrgency(input.event.analysis.urgency),
        confidence: input.event.analysis.confidence,
        receivedAt: new Date(input.event.messageReceivedAt),
      }
    : {
        intent: "unknown" as const,
        urgency: "normal" as const,
        confidence: 0,
        receivedAt: new Date(input.event.message.receivedAt),
      };

  const alert = await createAiReviewAlert(transaction, {
    tenantId: input.tenantId,
    conversationId: conversation.id,
    leadId: conversation.leadId,
    ...alertAttributes,
    now: input.now,
    takeoverActive,
    takeoverOwnerMembershipId: activeTakeover?.ownerMembershipId ?? null,
    source: "automation_rule",
  });

  return {
    status: "succeeded",
    safeErrorCode: null,
    resultMetadata: {
      alertId: alert.id,
      alertCreated: alert.created,
      humanTakeoverActive: takeoverActive,
    },
    conversationId: conversation.id,
  };
}
