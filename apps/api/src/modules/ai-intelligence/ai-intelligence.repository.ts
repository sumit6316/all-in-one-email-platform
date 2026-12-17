import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "../../generated/prisma/client.ts";
import { HttpError } from "../../errors/http-error.ts";
import { getConfiguredPermissions } from "../../auth/permissions.ts";
import {
  createAiReviewAlert,
  toConversationUrgency,
} from "./ai-alert.service.ts";
import type {
  IntelligenceAnalysisRecord,
  IntelligenceClaim,
  IntelligenceMessageContext,
  IntelligenceRepository,
} from "./ai-intelligence.types.ts";
import type { IntelligenceResult } from "./ai-intelligence.types.ts";

const messageSelect = {
  id: true,
  conversationId: true,
  fromEmailNormalized: true,
  subject: true,
  bodyText: true,
  receivedAt: true,
  conversation: {
    select: {
      id: true,
      leadId: true,
      status: true,
      humanTakeover: true,
      lastInboundAt: true,
    },
  },
} satisfies Prisma.EmailMessageSelect;

const executionSelect = {
  id: true,
  tenantId: true,
  conversationId: true,
  emailMessageId: true,
  model: true,
  status: true,
  safeErrorCode: true,
  createdAt: true,
  startedAt: true,
  completedAt: true,
  pipelineEvents: {
    where: { step: "intelligence.classification" },
    orderBy: [{ occurredAt: "desc" as const }, { id: "desc" as const }],
    take: 1,
    select: { metadata: true },
  },
} satisfies Prisma.AiExecutionSelect;

interface LockedRow {
  id: string;
}

interface ActorContext {
  tenantId: string;
  membershipId: string;
  userId: string;
}

const intelligenceExecutionWhere: Prisma.AiExecutionWhereInput = {
  pipelineEvents: {
    some: {
      step: {
        in: [
          "intelligence.classification.started",
          "intelligence.classification",
        ],
      },
    },
  },
};

function mapMessage(
  message: Prisma.EmailMessageGetPayload<{ select: typeof messageSelect }>,
): IntelligenceMessageContext {
  return {
    id: message.id,
    conversationId: message.conversationId,
    fromEmailNormalized: message.fromEmailNormalized,
    subject: message.subject,
    bodyText: message.bodyText,
    receivedAt: message.receivedAt,
    conversation: message.conversation,
  };
}

function mapExecution(
  execution: Prisma.AiExecutionGetPayload<{ select: typeof executionSelect }>,
): IntelligenceAnalysisRecord {
  return {
    id: execution.id,
    tenantId: execution.tenantId,
    conversationId: execution.conversationId,
    emailMessageId: execution.emailMessageId,
    model: execution.model,
    status: execution.status,
    safeErrorCode: execution.safeErrorCode,
    createdAt: execution.createdAt,
    startedAt: execution.startedAt,
    completedAt: execution.completedAt,
    resultMetadata: execution.pipelineEvents[0]?.metadata ?? null,
  };
}

function hashMessage(message: IntelligenceMessageContext): string {
  return createHash("sha256")
    .update(
      `${message.fromEmailNormalized}\n${message.subject}\n${message.bodyText ?? ""}`,
      "utf8",
    )
    .digest("hex");
}

async function ensureActor(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  requiredPermission?: string,
): Promise<void> {
  const rows = await transaction.$queryRaw<Array<LockedRow & {
    roleTenantId: string | null;
    systemRole: boolean;
    permissions: unknown;
  }>>`
    SELECT m."id", r."tenantId"::text AS "roleTenantId",
      r."systemRole", r."permissions"
    FROM "Membership" AS m
    INNER JOIN "Tenant" AS t ON t."id" = m."tenantId"
    INNER JOIN "User" AS u ON u."id" = m."userId"
    INNER JOIN "Role" AS r ON r."id" = m."roleId"
    WHERE m."id" = ${actor.membershipId}::uuid
      AND m."tenantId" = ${actor.tenantId}::uuid
      AND m."userId" = ${actor.userId}::uuid
      AND m."status" = 'active'
      AND t."status" = 'active'
      AND u."status" = 'active'
    FOR SHARE OF m, t, u
  `;
  if (rows.length !== 1) {
    throw new HttpError(403, "An active tenant membership is required.");
  }
  const membership = rows[0];
  if (
    requiredPermission &&
    (!membership ||
      membership.systemRole ||
      membership.roleTenantId !== actor.tenantId ||
      !getConfiguredPermissions(membership.permissions).includes(requiredPermission))
  ) {
    throw new HttpError(403, "Permission denied.");
  }
}

async function assertMessageLocked(
  transaction: Prisma.TransactionClient,
  tenantId: string,
  messageId: string,
): Promise<void> {
  const rows = await transaction.$queryRaw<LockedRow[]>`
    SELECT m."id"
    FROM "EmailMessage" AS m
    INNER JOIN "Conversation" AS c
      ON c."tenantId" = m."tenantId"
      AND c."id" = m."conversationId"
    WHERE m."id" = ${messageId}::uuid
      AND m."tenantId" = ${tenantId}::uuid
      AND m."direction" = 'inbound'
    FOR SHARE OF m, c
  `;
  if (rows.length !== 1) throw new HttpError(404, "Inbound message not found.");
}

function startedEventData(input: {
  tenantId: string;
  executionId: string;
  conversationId: string;
  leadId: string | null;
  now: Date;
}): Prisma.PipelineEventCreateInput {
  return {
    tenant: { connect: { id: input.tenantId } },
    aiExecution: { connect: { tenantId_id: {
      tenantId: input.tenantId,
      id: input.executionId,
    } } },
    conversation: { connect: { tenantId_id: {
      tenantId: input.tenantId,
      id: input.conversationId,
    } } },
    ...(input.leadId
      ? { lead: { connect: { tenantId_id: { tenantId: input.tenantId, id: input.leadId } } } }
      : {}),
    step: "intelligence.classification.started",
    label: "Email intelligence classification started",
    status: "running",
    safeMessage: "Email classification started.",
    metadata: {},
    occurredAt: input.now,
  };
}

function resultEventMetadata(
  result: IntelligenceResult,
  inputHash: string,
): Prisma.InputJsonObject {
  return {
    promptVersion: result.promptVersion,
    inputHash,
    result: {
      intent: result.intent,
      sentiment: result.sentiment,
      urgency: result.urgency,
      leadIntent: result.leadIntent,
      entities: result.entities.map((entity) => ({
        type: entity.type,
        value: entity.value,
        evidence: entity.evidence,
      })),
      escalationRequired: result.escalationRequired,
      escalationReason: result.escalationReason,
      confidence: result.confidence,
      explanation: result.explanation,
      provider: result.provider,
      model: result.model,
      promptVersion: result.promptVersion,
      analyzedAt: result.analyzedAt,
      fallback: result.fallback,
    },
  };
}

export class PrismaAiIntelligenceRepository implements IntelligenceRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async claimAnalysis(input: {
    actor: Parameters<IntelligenceRepository["claimAnalysis"]>[0]["actor"];
    messageId: string;
    model: string;
    correlationId: string;
    now: Date;
  }): Promise<IntelligenceClaim> {
    return this.prisma.$transaction(async (transaction) => {
      if (input.actor.actorType === "user") {
        await ensureActor(transaction, input.actor, "ai:intelligence:run");
      }

      const lockKey = `${input.actor.tenantId}:${input.correlationId}`;
      await transaction.$executeRaw`
        SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))
      `;
      await assertMessageLocked(transaction, input.actor.tenantId, input.messageId);

      const storedMessage = await transaction.emailMessage.findFirst({
        where: {
          id: input.messageId,
          tenantId: input.actor.tenantId,
          direction: "inbound",
        },
        select: messageSelect,
      });
      if (!storedMessage) return { kind: "notFound" };
      const message = mapMessage(storedMessage);
      const inputHash = hashMessage(message);

      const existing = await transaction.aiExecution.findUnique({
        where: {
          tenantId_correlationId: {
            tenantId: input.actor.tenantId,
            correlationId: input.correlationId,
          },
        },
        select: executionSelect,
      });
      if (existing) {
        const analysis = mapExecution(existing);
        if (
          analysis.resultMetadata &&
          (existing.status === "succeeded" || existing.status === "failed")
        ) {
          return { kind: "existing", analysis };
        }
        if (
          existing.status === "running" &&
          input.now.getTime() - existing.startedAt.getTime() < 5 * 60 * 1000
        ) {
          return { kind: "running", analysis };
        }

        await transaction.aiExecution.update({
          where: {
            tenantId_id: { tenantId: input.actor.tenantId, id: existing.id },
          },
          data: {
            status: "running",
            startedAt: input.now,
            completedAt: null,
            safeErrorCode: null,
            hash: inputHash,
            inputRef: `sha256:${inputHash}`,
          },
        });
        await transaction.pipelineEvent.create({
          data: startedEventData({
            tenantId: input.actor.tenantId,
            executionId: existing.id,
            conversationId: message.conversationId,
            leadId: message.conversation.leadId,
            now: input.now,
          }),
        });
        return {
          kind: "claimed",
          executionId: existing.id,
          inputHash,
          message,
        };
      }

      const execution = await transaction.aiExecution.create({
        data: {
          tenantId: input.actor.tenantId,
          conversationId: message.conversationId,
          leadId: message.conversation.leadId,
          emailMessageId: message.id,
          correlationId: input.correlationId,
          model: input.model,
          status: "running",
          inputRef: `sha256:${inputHash}`,
          hash: inputHash,
          startedAt: input.now,
        },
        select: { id: true },
      });
      await transaction.pipelineEvent.create({
        data: startedEventData({
          tenantId: input.actor.tenantId,
          executionId: execution.id,
          conversationId: message.conversationId,
          leadId: message.conversation.leadId,
          now: input.now,
        }),
      });
      return {
        kind: "claimed",
        executionId: execution.id,
        inputHash,
        message,
      };
    });
  }

  async completeAnalysis(input: {
    actor: Parameters<IntelligenceRepository["completeAnalysis"]>[0]["actor"];
    executionId: string;
    inputHash: string;
    result: IntelligenceResult;
    failed: boolean;
    safeErrorCode: string | null;
    now: Date;
  }): Promise<IntelligenceAnalysisRecord> {
    return this.prisma.$transaction(async (transaction) => {
      if (input.actor.actorType === "user") {
        await ensureActor(transaction, input.actor, "ai:intelligence:run");
      }
      const execution = await transaction.aiExecution.findFirst({
        where: { id: input.executionId, tenantId: input.actor.tenantId },
        select: {
          id: true,
          conversationId: true,
          emailMessageId: true,
          leadId: true,
        },
      });
      if (!execution?.conversationId || !execution.emailMessageId) {
        throw new HttpError(404, "Intelligence analysis not found.");
      }
      const lockedConversation = await transaction.$queryRaw<LockedRow[]>`
        SELECT "id"
        FROM "Conversation"
        WHERE "tenantId" = ${input.actor.tenantId}::uuid
          AND "id" = ${execution.conversationId}::uuid
        FOR UPDATE
      `;
      if (lockedConversation.length !== 1) {
        throw new HttpError(404, "Conversation not found.");
      }

      const message = await transaction.emailMessage.findFirst({
        where: {
          id: execution.emailMessageId,
          tenantId: input.actor.tenantId,
          conversationId: execution.conversationId,
          direction: "inbound",
        },
        select: { id: true, subject: true, receivedAt: true },
      });
      const conversation = await transaction.conversation.findFirst({
        where: { id: execution.conversationId, tenantId: input.actor.tenantId },
        select: {
          id: true,
          leadId: true,
          status: true,
          humanTakeover: true,
          lastInboundAt: true,
        },
      });
      if (!message || !conversation) {
        throw new HttpError(404, "Inbound message not found.");
      }

      const activeTakeover = await transaction.humanTakeover.findFirst({
        where: {
          tenantId: input.actor.tenantId,
          conversationId: conversation.id,
          status: "active",
        },
        orderBy: [{ startedAt: "desc" }, { id: "desc" }],
        select: { ownerMembershipId: true },
      });
      const takeoverActive = conversation.humanTakeover || activeTakeover !== null;
      const messageIsLatest =
        message.receivedAt !== null &&
        (!conversation.lastInboundAt ||
          message.receivedAt.getTime() >= conversation.lastInboundAt.getTime());

      if (!takeoverActive) {
        if (messageIsLatest || input.result.escalationRequired) {
          await transaction.conversation.updateMany({
            where: { id: conversation.id, tenantId: input.actor.tenantId },
            data: {
              ...(messageIsLatest
                ? {
                    intent: input.result.intent,
                    intentConfidence: new Prisma.Decimal(input.result.confidence),
                    urgency: toConversationUrgency(input.result.urgency),
                    reason:
                      input.result.escalationReason ?? input.result.explanation,
                    summary: input.result.explanation,
                  }
                : {}),
              ...(input.result.escalationRequired
                ? { status: "needs_review", reviewStatus: "needs_review" }
                : {}),
            },
          });
        }
      }

      if (input.result.escalationRequired) {
        await createAiReviewAlert(transaction, {
          tenantId: input.actor.tenantId,
          conversationId: conversation.id,
          leadId: conversation.leadId,
          intent: input.result.intent,
          confidence: input.result.confidence,
          urgency: toConversationUrgency(input.result.urgency),
          receivedAt: message.receivedAt ?? input.now,
          now: input.now,
          takeoverActive,
          takeoverOwnerMembershipId: activeTakeover?.ownerMembershipId ?? null,
          source: "ai_escalation",
        });
      }

      const event = await transaction.pipelineEvent.create({
        data: {
          tenantId: input.actor.tenantId,
          aiExecutionId: execution.id,
          conversationId: conversation.id,
          leadId: conversation.leadId,
          step: "intelligence.classification",
          label: input.failed
            ? "Email intelligence used conservative fallback"
            : "Email intelligence classification completed",
          status: input.failed ? "error" : "success",
          safeMessage: input.failed
            ? "The classifier failed; mandatory human review was requested."
            : "The inbound email was classified.",
          metadata: resultEventMetadata(input.result, input.inputHash),
          occurredAt: input.now,
        },
        select: { id: true },
      });
      await transaction.aiExecution.update({
        where: {
          tenantId_id: { tenantId: input.actor.tenantId, id: execution.id },
        },
        data: {
          status: input.failed ? "failed" : "succeeded",
          hash: input.inputHash,
          outputRef: event.id,
          safeErrorCode: input.safeErrorCode,
          completedAt: input.now,
        },
      });
      await transaction.auditLog.create({
        data: {
          tenantId: input.actor.tenantId,
          actorType: "worker",
          actorExternalId: "ai-intelligence",
          leadId: conversation.leadId,
          conversationId: conversation.id,
          event: "ai.intelligence.analyzed",
          classification: input.result.intent,
          confidence: new Prisma.Decimal(input.result.confidence),
          ruleApplied: input.result.escalationRequired
            ? "mandatory-human-review"
            : null,
          outcome: input.result.escalationRequired
            ? "Held_for_approval"
            : input.failed
              ? "Failed"
              : "Updated",
          source: "worker",
          details: input.failed
            ? "Classification fallback was applied."
            : "Inbound email intelligence was persisted.",
          afterMetadata: {
            analysisId: execution.id,
            emailMessageId: message.id,
            intent: input.result.intent,
            urgency: input.result.urgency,
            escalationRequired: input.result.escalationRequired,
            fallback: input.result.fallback,
          },
          timestamp: input.now,
        },
      });

      await transaction.automationEventOutbox.upsert({
        where: {
          tenantId_triggerType_sourceEventId: {
            tenantId: input.actor.tenantId,
            triggerType: "ai_intelligence_completed",
            sourceEventId: execution.id,
          },
        },
        create: {
          tenantId: input.actor.tenantId,
          triggerType: "ai_intelligence_completed",
          sourceEventId: execution.id,
          payload: {
            version: 1,
            type: "ai_intelligence.completed",
            tenantId: input.actor.tenantId,
            sourceEventId: execution.id,
            analysisId: execution.id,
            messageId: message.id,
            conversationId: conversation.id,
            occurredAt: input.now.toISOString(),
            messageReceivedAt: (message.receivedAt ?? input.now).toISOString(),
            analysis: {
              intent: input.result.intent,
              urgency: input.result.urgency,
              confidence: input.result.confidence,
              escalationRequired: input.result.escalationRequired,
              fallback: input.result.fallback,
            },
          },
          createdAt: input.now,
          updatedAt: input.now,
        },
        update: {},
      });

      const persisted = await transaction.aiExecution.findFirst({
        where: { id: execution.id, tenantId: input.actor.tenantId },
        select: executionSelect,
      });
      if (!persisted) throw new Error("Persisted intelligence analysis could not be read.");
      return mapExecution(persisted);
    });
  }

  async getAnalysis(
    tenantId: string,
    analysisId: string,
  ): Promise<IntelligenceAnalysisRecord | null> {
    const execution = await this.prisma.aiExecution.findFirst({
      where: {
        id: analysisId,
        tenantId,
        ...intelligenceExecutionWhere,
      },
      select: executionSelect,
    });
    return execution ? mapExecution(execution) : null;
  }

  async listConversationAnalyses(
    tenantId: string,
    conversationId: string,
    page: number,
    limit: number,
  ): Promise<{ analyses: IntelligenceAnalysisRecord[]; total: number }> {
    const where: Prisma.AiExecutionWhereInput = {
      tenantId,
      conversationId,
      emailMessageId: { not: null },
      ...intelligenceExecutionWhere,
    };
    const [executions, total] = await this.prisma.$transaction([
      this.prisma.aiExecution.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * limit,
        take: limit,
        select: executionSelect,
      }),
      this.prisma.aiExecution.count({ where }),
    ]);
    return {
      analyses: executions.map(mapExecution),
      total,
    };
  }

  async getAnalysisMessage(
    tenantId: string,
    analysisId: string,
  ): Promise<string | null> {
    const execution = await this.prisma.aiExecution.findFirst({
      where: {
        id: analysisId,
        tenantId,
        emailMessageId: { not: null },
        ...intelligenceExecutionWhere,
      },
      select: { emailMessageId: true },
    });
    return execution?.emailMessageId ?? null;
  }
}
