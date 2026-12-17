import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "../../generated/prisma/client.ts";
import { HttpError } from "../../errors/http-error.ts";
import { getConfiguredPermissions } from "../../auth/permissions.ts";
import type {
  WorkflowFailureRepository,
  WorkflowStage,
  WorkflowActor,
} from "./ai-workflow.types.ts";

interface LockedRow {
  id: string;
}

async function ensureActor(
  transaction: Prisma.TransactionClient,
  actor: WorkflowActor,
): Promise<void> {
  const rows = await transaction.$queryRaw<LockedRow[]>`
    SELECT m."id"
    FROM "Membership" AS m
    INNER JOIN "Tenant" AS t ON t."id" = m."tenantId"
    INNER JOIN "User" AS u ON u."id" = m."userId"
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
}

const stageLabel: Record<WorkflowStage, string> = {
  intelligence: "Email intelligence orchestration failed",
  drafting: "Reply drafting orchestration failed",
  approval: "Approval submission orchestration failed",
};

export class PrismaWorkflowFailureRepository implements WorkflowFailureRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async lastFailure(tenantId: string, messageId: string) {
    const execution = await this.prisma.aiExecution.findFirst({
      where: {
        tenantId,
        emailMessageId: messageId,
        model: "ai-email-workflow",
        status: "failed",
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        safeErrorCode: true,
        createdAt: true,
        pipelineEvents: {
          where: { step: { in: ["workflow.intelligence.failed", "workflow.drafting.failed", "workflow.approval.failed"] } },
          select: { step: true },
          take: 1,
        },
      },
    });
    const step = execution?.pipelineEvents[0]?.step;
    const stage: WorkflowStage | null = step === "workflow.intelligence.failed" ? "intelligence"
      : step === "workflow.drafting.failed" ? "drafting"
        : step === "workflow.approval.failed" ? "approval" : null;
    return execution && stage
      ? { stage, safeErrorCode: execution.safeErrorCode, occurredAt: execution.createdAt }
      : null;
  }

  async hasWorkflowPermissions(actor: WorkflowActor): Promise<boolean> {
    const rows = await this.prisma.$queryRaw<Array<{
      roleTenantId: string | null;
      systemRole: boolean;
      permissions: unknown;
    }>>`
      SELECT r."tenantId"::text AS "roleTenantId",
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
    `;
    const membership = rows[0];
    if (
      !membership ||
      membership.systemRole ||
      membership.roleTenantId !== actor.tenantId
    ) {
      return false;
    }
    const permissions = getConfiguredPermissions(membership.permissions);
    return [
      "ai:intelligence:run",
      "ai:replies:create",
      "ai:replies:submit",
    ].every((permission) => permissions.includes(permission));
  }

  async recordFailure(input: {
    actor: WorkflowActor;
    messageId: string;
    stage: WorkflowStage;
    safeErrorCode: string;
    now: Date;
  }): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      await ensureActor(transaction, input.actor);
      const message = await transaction.emailMessage.findFirst({
        where: {
          id: input.messageId,
          tenantId: input.actor.tenantId,
          direction: "inbound",
        },
        select: { id: true, conversationId: true, conversation: { select: { leadId: true } } },
      });
      if (!message) return;
      const execution = await transaction.aiExecution.create({
        data: {
          tenantId: input.actor.tenantId,
          conversationId: message.conversationId,
          leadId: message.conversation.leadId,
          emailMessageId: message.id,
          correlationId: randomUUID(),
          model: "ai-email-workflow",
          status: "failed",
          safeErrorCode: input.safeErrorCode,
          startedAt: input.now,
          completedAt: input.now,
        },
        select: { id: true },
      });
      await transaction.pipelineEvent.create({
        data: {
          tenantId: input.actor.tenantId,
          aiExecutionId: execution.id,
          conversationId: message.conversationId,
          leadId: message.conversation.leadId,
          step: `workflow.${input.stage}.failed`,
          label: stageLabel[input.stage],
          status: "error",
          safeMessage: "AI workflow processing failed; an authorized user may retry.",
          metadata: {
            stage: input.stage,
            safeErrorCode: input.safeErrorCode,
          },
          occurredAt: input.now,
        },
      });
      await transaction.auditLog.create({
        data: {
          tenantId: input.actor.tenantId,
          actorType: "user",
          actorMembershipId: input.actor.membershipId,
          leadId: message.conversation.leadId,
          conversationId: message.conversationId,
          event: "ai.workflow.failed",
          outcome: "Failed",
          source: "user",
          details: "AI workflow processing failed; no email was sent.",
          afterMetadata: {
            executionId: execution.id,
            messageId: message.id,
            stage: input.stage,
            safeErrorCode: input.safeErrorCode,
          },
          timestamp: input.now,
        },
      });
    });
  }
}
