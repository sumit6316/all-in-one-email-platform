import { Prisma, type PrismaClient } from "../../generated/prisma/client.ts";
import type { FollowUpActor } from "./follow-up.types.ts";
import { followUpConditionsSchema } from "./follow-up.validation.ts";

const LEASE_MILLISECONDS = 5 * 60_000;
const MAX_GENERATION_ATTEMPTS = 3;

interface LockedFollowUp {
  id: string;
}

interface InvalidFollowUp {
  id: string;
  tenantId: string;
  conversationId: string;
  outboundMessageId: string | null;
  reason: string;
}

export interface FollowUpExecutionJob {
  id: string;
  tenantId: string;
  conversationId: string;
  sequenceId: string;
  sequenceVersion: number;
  step: number;
  draftVersionId: string | null;
  outboundMessageId: string | null;
  sourceOutboundMessageId: string;
  scheduledFor: Date;
  actor: FollowUpActor;
  previousOutbound: {
    subject: string;
    bodyText: string;
    submittedAt: Date;
  };
}

export interface FollowUpSendJob {
  id: string;
  tenantId: string;
  sequenceId: string;
  conversationId: string;
  outboundMessageId: string;
  actor: FollowUpActor;
}

async function writeWorkerAudit(
  transaction: Prisma.TransactionClient,
  input: {
    tenantId: string;
    conversationId: string;
    followUpId: string;
    event: string;
    details: string;
    outcome?: "Updated" | "Failed" | "Cancelled" | "Held_for_approval";
    metadata?: Prisma.InputJsonObject;
    now: Date;
  },
): Promise<void> {
  await transaction.auditLog.create({
    data: {
      tenantId: input.tenantId,
      actorType: "worker",
      actorExternalId: "follow-up-worker",
      conversationId: input.conversationId,
      event: input.event,
      outcome: input.outcome ?? "Updated",
      source: "worker",
      details: input.details,
      afterMetadata: { followUpId: input.followUpId, ...(input.metadata ?? {}) },
      timestamp: input.now,
    },
  });
}

export class PrismaFollowUpWorkerRepository {
  private readonly prisma: PrismaClient;
  private readonly workerId: string;

  constructor(prisma: PrismaClient, workerId: string) {
    this.prisma = prisma;
    this.workerId = workerId;
  }

  async sweepInvalidPending(now: Date, limit = 100): Promise<number> {
    const candidates = await this.prisma.$queryRaw<InvalidFollowUp[]>`
      SELECT f."id", f."tenantId", f."conversationId", f."outboundMessageId",
        CASE
          WHEN t."status" <> 'active' THEN 'tenant_inactive'
          WHEN s."active" IS DISTINCT FROM TRUE THEN 'sequence_inactive'
          WHEN c."status" = 'closed' THEN 'conversation_closed'
          WHEN c."humanTakeover" = TRUE OR EXISTS (
            SELECT 1 FROM "HumanTakeover" h
            WHERE h."tenantId" = f."tenantId"
              AND h."conversationId" = f."conversationId"
              AND h."status" = 'active'
          ) THEN 'human_takeover'
          WHEN a."status" <> 'connected' THEN 'email_account_disconnected'
          WHEN src."status" NOT IN ('provider_submitted', 'delivered') THEN 'previous_outbound_not_submitted'
          WHEN inbound."receivedAt" > src."submittedAt" THEN 'customer_replied'
          WHEN EXISTS (
            SELECT 1 FROM "SuppressionEntry" se
            WHERE se."tenantId" = f."tenantId"
              AND se."emailNormalized" = src."recipientEmailNormalized"
              AND se."active" = TRUE
              AND (se."expiresAt" IS NULL OR se."expiresAt" > ${now})
          ) THEN 'recipient_suppressed'
          ELSE 'followup_ineligible'
        END AS "reason"
      FROM "FollowUp" f
      JOIN "Tenant" t ON t."id" = f."tenantId"
      LEFT JOIN "FollowUpSequence" s
        ON s."id" = f."sequenceId" AND s."tenantId" = f."tenantId"
      JOIN "Conversation" c
        ON c."id" = f."conversationId" AND c."tenantId" = f."tenantId"
      JOIN "EmailAccount" a
        ON a."id" = f."emailAccountId" AND a."tenantId" = f."tenantId"
      LEFT JOIN "OutboundMessage" src
        ON src."id" = f."sourceOutboundMessageId" AND src."tenantId" = f."tenantId"
      LEFT JOIN LATERAL (
        SELECT e."receivedAt"
        FROM "EmailMessage" e
        WHERE e."tenantId" = f."tenantId"
          AND e."conversationId" = f."conversationId"
          AND e."direction" = 'inbound'
        ORDER BY e."receivedAt" DESC NULLS LAST, e."id" DESC
        LIMIT 1
      ) inbound ON TRUE
      WHERE f."status" IN ('scheduled', 'queued', 'awaiting_approval', 'retry_pending')
        AND (
          t."status" <> 'active'
          OR s."active" IS DISTINCT FROM TRUE
          OR c."status" = 'closed'
          OR c."humanTakeover" = TRUE
          OR EXISTS (
            SELECT 1 FROM "HumanTakeover" h
            WHERE h."tenantId" = f."tenantId"
              AND h."conversationId" = f."conversationId"
              AND h."status" = 'active'
          )
          OR a."status" <> 'connected'
          OR src."status" NOT IN ('provider_submitted', 'delivered')
          OR inbound."receivedAt" > src."submittedAt"
          OR EXISTS (
            SELECT 1 FROM "SuppressionEntry" se
            WHERE se."tenantId" = f."tenantId"
              AND se."emailNormalized" = src."recipientEmailNormalized"
              AND se."active" = TRUE
              AND (se."expiresAt" IS NULL OR se."expiresAt" > ${now})
          )
        )
      ORDER BY f."scheduledFor" ASC, f."id" ASC
      LIMIT ${limit}
    `;
    let cancelled = 0;
    for (const candidate of candidates) {
      await this.prisma.$transaction(async (transaction) => {
        const updated = await transaction.followUp.updateMany({
          where: {
            id: candidate.id,
            tenantId: candidate.tenantId,
            status: { in: ["scheduled", "queued", "awaiting_approval", "retry_pending"] },
          },
          data: {
            status: "cancelled",
            cancellationReason: candidate.reason,
            cancelledAt: now,
            lastErrorCode: candidate.reason,
            updatedAt: now,
          },
        });
        if (updated.count !== 1) return;
        if (candidate.outboundMessageId) {
          await transaction.approvalRequest.updateMany({
            where: { tenantId: candidate.tenantId, outboundMessageId: candidate.outboundMessageId, status: "pending" },
            data: { status: "cancelled", decidedAt: now },
          });
          await transaction.outboundMessage.updateMany({
            where: {
              id: candidate.outboundMessageId,
              tenantId: candidate.tenantId,
              status: { in: ["draft", "pending_approval", "approved", "retry_pending"] },
            },
            data: { status: "cancelled", cancelledAt: now },
          });
        }
        await writeWorkerAudit(transaction, {
          tenantId: candidate.tenantId,
          conversationId: candidate.conversationId,
          followUpId: candidate.id,
          event: "followup.cancelled",
          outcome: "Cancelled",
          details: "Pending follow-up cancelled because it is no longer eligible.",
          metadata: { reason: candidate.reason },
          now,
        });
        cancelled += 1;
      });
    }
    return cancelled;
  }

  async syncApprovals(now: Date, limit = 100): Promise<number> {
    const candidates = await this.prisma.followUp.findMany({
      where: { status: "awaiting_approval", draftVersionId: { not: null } },
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
      take: limit,
      select: {
        id: true,
        tenantId: true,
        conversationId: true,
        outboundMessageId: true,
        draftVersionId: true,
        outboundMessage: {
          select: {
            status: true,
            approvalRequest: {
              select: { id: true, status: true, expiresAt: true },
            },
          },
        },
      },
    });
    let updatedCount = 0;
    for (const candidate of candidates) {
      await this.prisma.$transaction(async (transaction) => {
        const row = await transaction.followUp.findFirst({
          where: { id: candidate.id, tenantId: candidate.tenantId, status: "awaiting_approval" },
          select: {
            id: true,
            tenantId: true,
            conversationId: true,
            outboundMessageId: true,
            outboundMessage: {
              select: { status: true, approvalRequest: { select: { id: true, status: true, expiresAt: true } } },
            },
          },
        });
        if (!row?.outboundMessage?.approvalRequest) {
          await cancelFollowUp(transaction, candidate.tenantId, candidate.id, now, "approval_missing");
          updatedCount += 1;
          return;
        }
        const approval = row.outboundMessage.approvalRequest;
        if (approval.status === "pending" && approval.expiresAt && approval.expiresAt <= now) {
          await transaction.approvalRequest.updateMany({
            where: { id: approval.id, tenantId: candidate.tenantId, status: "pending" },
            data: { status: "expired", decidedAt: now },
          });
          await transaction.outboundMessage.updateMany({
            where: { id: row.outboundMessageId!, tenantId: candidate.tenantId, status: "pending_approval" },
            data: { status: "cancelled", cancelledAt: now },
          });
          await cancelFollowUp(transaction, candidate.tenantId, candidate.id, now, "approval_expired");
          await writeWorkerAudit(transaction, {
            tenantId: candidate.tenantId,
            conversationId: candidate.conversationId,
            followUpId: candidate.id,
            event: "followup.approval.expired",
            outcome: "Cancelled",
            details: "The follow-up was cancelled because human approval expired.",
            now,
          });
          updatedCount += 1;
          return;
        }
        if (approval.status === "approved" && row.outboundMessage.status === "approved") {
          const result = await transaction.followUp.updateMany({
            where: { id: candidate.id, tenantId: candidate.tenantId, status: "awaiting_approval" },
            data: { status: "queued", scheduledFor: now, queuedAt: now, updatedAt: now },
          });
          if (result.count === 1) {
            await writeWorkerAudit(transaction, {
              tenantId: candidate.tenantId,
              conversationId: candidate.conversationId,
              followUpId: candidate.id,
              event: "followup.approval.confirmed",
              outcome: "Updated",
              details: "The approved exact draft version was queued for sending.",
              metadata: { approvalId: approval.id },
              now,
            });
            updatedCount += 1;
          }
          return;
        }
        if (["rejected", "cancelled", "expired"].includes(approval.status)) {
          await transaction.outboundMessage.updateMany({
            where: { id: row.outboundMessageId!, tenantId: candidate.tenantId, status: { in: ["pending_approval", "approved"] } },
            data: { status: "cancelled", cancelledAt: now },
          });
          await cancelFollowUp(transaction, candidate.tenantId, candidate.id, now, `approval_${approval.status}`);
          await writeWorkerAudit(transaction, {
            tenantId: candidate.tenantId,
            conversationId: candidate.conversationId,
            followUpId: candidate.id,
            event: "followup.approval.rejected",
            outcome: "Cancelled",
            details: "The follow-up was cancelled because its draft was not approved.",
            metadata: { approvalId: approval.id, approvalStatus: approval.status },
            now,
          });
          updatedCount += 1;
        }
      });
    }
    return updatedCount;
  }

  async claimDraftJob(now: Date): Promise<FollowUpExecutionJob | null> {
    return this.prisma.$transaction(async (transaction) => {
      const rows = await transaction.$queryRaw<LockedFollowUp[]>`
        SELECT "id"
        FROM "FollowUp"
        WHERE (
          ("status" = 'scheduled' AND "scheduledFor" <= ${now})
          OR ("status" = 'processing' AND "leaseUntil" <= ${now})
        )
        ORDER BY "scheduledFor" ASC, "id" ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      `;
      const rowId = rows[0]?.id;
      if (!rowId) return null;
      const leaseUntil = new Date(now.getTime() + LEASE_MILLISECONDS);
      const claimed = await transaction.followUp.updateMany({
        where: { id: rowId, status: { in: ["scheduled", "processing"] } },
        data: {
          status: "processing",
          leaseOwner: this.workerId,
          leaseUntil,
          attemptCount: { increment: 1 },
          updatedAt: now,
        },
      });
      if (claimed.count !== 1) return null;
      const job = await transaction.followUp.findFirst({
        where: { id: rowId },
        select: {
          id: true,
          tenantId: true,
          conversationId: true,
          sequenceId: true,
          sequenceVersion: true,
          sequenceStep: true,
          draftVersionId: true,
          outboundMessageId: true,
          sourceOutboundMessageId: true,
          scheduledFor: true,
          attemptCount: true,
          sequence: {
            select: {
              active: true,
              version: true,
              maxFollowUps: true,
              conditions: true,
              createdBy: {
                select: {
                  id: true,
                  userId: true,
                  status: true,
                },
              },
            },
          },
          sourceOutboundMessage: {
            select: {
              status: true,
              submittedAt: true,
              recipientEmailNormalized: true,
              draftVersion: { select: { subject: true, bodyText: true } },
            },
          },
          conversation: {
            select: {
              status: true,
              intent: true,
              humanTakeover: true,
              lastInboundAt: true,
              humanTakeovers: { where: { status: "active" }, select: { id: true }, take: 1 },
              lead: { select: { id: true, status: true, deletedAt: true } },
              emailAccount: { select: { id: true, status: true } },
              emailMessages: {
                where: { direction: "inbound" },
                orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
                take: 1,
                select: { receivedAt: true },
              },
              tenant: {
                select: {
                  status: true,
                  systemControl: { select: { state: true, sendingPaused: true } },
                },
              },
            },
          },
        },
      });
      if (!job?.sequenceId || !job.sourceOutboundMessageId || job.sequenceStep === null || job.sequenceVersion === null) {
        await cancelFollowUp(transaction, job?.tenantId ?? "", rowId, now, "invalid_sequence_reference");
        return null;
      }

      const source = job.sourceOutboundMessage;
      const conversation = job.conversation;
      const suppression = source
        ? await transaction.suppressionEntry.findFirst({
            where: {
              tenantId: job.tenantId,
              emailNormalized: source.recipientEmailNormalized,
              active: true,
              OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
            },
            select: { id: true },
          })
        : null;
      const conditionsResult = job.sequence?.conditions
        ? followUpConditionsSchema.safeParse(job.sequence.conditions)
        : null;
      const conditions = conditionsResult?.success ? conditionsResult.data : undefined;
      const latestInboundAt = conversation?.emailMessages[0]?.receivedAt;
      let reason: string | null = null;
      if (!job.sequence?.active || job.sequence.version !== job.sequenceVersion) {
        reason = "sequence_inactive";
      } else if (conditionsResult && !conditionsResult.success) {
        reason = "sequence_configuration_invalid";
      } else if (job.sequenceStep > job.sequence.maxFollowUps) {
        reason = "maximum_followups_reached";
      } else if (suppression) {
        reason = "recipient_suppressed";
      } else if (!source || !["provider_submitted", "delivered"].includes(source.status) || !source.submittedAt) {
        reason = "previous_outbound_not_submitted";
      } else if (!conversation?.tenant || conversation.tenant.status !== "active") {
        reason = "tenant_inactive";
      } else if (
        !conversation.tenant.systemControl ||
        conversation.tenant.systemControl.state !== "running" ||
        conversation.tenant.systemControl.sendingPaused
      ) {
        reason = "tenant_sending_paused";
      } else if (
        conversation.status !== "open" ||
        conversation.humanTakeover ||
        conversation.humanTakeovers.length > 0
      ) {
        reason = "conversation_ineligible";
      } else if (
        !conversation.lead ||
        conversation.lead.deletedAt !== null ||
        conversation.lastInboundAt && conversation.lastInboundAt > source.submittedAt ||
        latestInboundAt && latestInboundAt > source.submittedAt
      ) {
        reason = "customer_replied_or_lead_unavailable";
      } else if (
        conditions?.conversationStatuses?.length &&
        !conditions.conversationStatuses.includes(conversation.status as "open" | "needs_review") ||
        conditions?.intents?.length &&
        !conditions.intents.includes(conversation.intent) ||
        conditions?.leadStatuses?.length &&
        (!conversation.lead || !conditions.leadStatuses.includes(conversation.lead.status))
      ) {
        reason = "sequence_conditions_not_met";
      } else if (!conversation.emailAccount || conversation.emailAccount.status !== "connected") {
        reason = "email_account_disconnected";
      } else if (!job.sequence.createdBy || job.sequence.createdBy.status !== "active") {
        reason = "sequence_owner_inactive";
      }
      if (reason) {
        if (reason === "tenant_sending_paused") {
          await transaction.followUp.updateMany({
            where: { id: rowId, tenantId: job.tenantId, status: "processing" },
            data: {
              status: "scheduled",
              scheduledFor: new Date(now.getTime() + 60_000),
              leaseOwner: null,
              leaseUntil: null,
              lastErrorCode: reason,
              updatedAt: now,
            },
          });
          return null;
        }
        await cancelFollowUp(transaction, job.tenantId, rowId, now, reason);
        await writeWorkerAudit(transaction, {
          tenantId: job.tenantId,
          conversationId: job.conversationId,
          followUpId: rowId,
          event: "followup.cancelled",
          outcome: "Cancelled",
          details: "A follow-up was cancelled after execution eligibility was rechecked.",
          metadata: { reason },
          now,
        });
        return null;
      }

      if (job.attemptCount > MAX_GENERATION_ATTEMPTS && !job.draftVersionId) {
        await cancelFollowUp(transaction, job.tenantId, rowId, now, "generation_attempt_limit");
        return null;
      }
      if (!job.sequence || !source || !conversation.lead || !job.sequence.createdBy) return null;
      await writeWorkerAudit(transaction, {
        tenantId: job.tenantId,
        conversationId: job.conversationId,
        followUpId: rowId,
        event: "followup.execution.started",
        details: "A due follow-up was claimed for draft generation.",
        metadata: { attempt: job.attemptCount },
        now,
      });
      return {
        id: job.id,
        tenantId: job.tenantId,
        conversationId: job.conversationId,
        sequenceId: job.sequenceId,
        sequenceVersion: job.sequenceVersion,
        step: job.sequenceStep,
        draftVersionId: job.draftVersionId,
        outboundMessageId: job.outboundMessageId,
        sourceOutboundMessageId: job.sourceOutboundMessageId,
        scheduledFor: job.scheduledFor,
        actor: {
          tenantId: job.tenantId,
          membershipId: job.sequence.createdBy.id,
          userId: job.sequence.createdBy.userId,
        },
        previousOutbound: {
          subject: source.draftVersion.subject,
          bodyText: source.draftVersion.bodyText,
          submittedAt: source.submittedAt ?? now,
        },
      };
    });
  }

  async attachGeneratedDraft(
    job: FollowUpExecutionJob,
    draftVersionId: string,
    now: Date,
  ): Promise<string | null> {
    return this.prisma.$transaction(async (transaction) => {
      const outbound = await transaction.outboundMessage.findFirst({
        where: { tenantId: job.tenantId, draftVersionId },
        select: { id: true },
      });
      if (!outbound) return null;
      const updated = await transaction.followUp.updateMany({
        where: {
          id: job.id,
          tenantId: job.tenantId,
          status: "processing",
          leaseOwner: this.workerId,
        },
        data: { draftVersionId, outboundMessageId: outbound.id, updatedAt: now },
      });
      return updated.count === 1 ? outbound.id : null;
    });
  }

  async awaitApproval(
    job: FollowUpExecutionJob,
    draftVersionId: string,
    now: Date,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (transaction) => {
      const updated = await transaction.followUp.updateMany({
        where: {
          id: job.id,
          tenantId: job.tenantId,
          status: "processing",
          leaseOwner: this.workerId,
        },
        data: {
          status: "awaiting_approval",
          leaseOwner: null,
          leaseUntil: null,
          lastErrorCode: null,
          updatedAt: now,
        },
      });
      if (updated.count !== 1) return false;
      await writeWorkerAudit(transaction, {
        tenantId: job.tenantId,
        conversationId: job.conversationId,
        followUpId: job.id,
        event: "followup.approval.requested",
        outcome: "Held_for_approval",
        details: "A generated follow-up draft was submitted for human approval.",
        metadata: { draftVersionId },
        now,
      });
      return true;
    });
  }

  async failDraft(job: FollowUpExecutionJob, code: string, now: Date): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      const row = await transaction.followUp.findFirst({
        where: { id: job.id, tenantId: job.tenantId, status: "processing", leaseOwner: this.workerId },
        select: { attemptCount: true },
      });
      if (!row) return;
      const canRetry = row.attemptCount < MAX_GENERATION_ATTEMPTS;
      await transaction.followUp.updateMany({
        where: { id: job.id, tenantId: job.tenantId, status: "processing", leaseOwner: this.workerId },
        data: {
          status: canRetry ? "scheduled" : "failed",
          scheduledFor: canRetry ? new Date(now.getTime() + row.attemptCount * 60_000) : now,
          lastErrorCode: code,
          leaseOwner: null,
          leaseUntil: null,
          updatedAt: now,
        },
      });
      await writeWorkerAudit(transaction, {
        tenantId: job.tenantId,
        conversationId: job.conversationId,
        followUpId: job.id,
        event: canRetry ? "followup.execution.retry_scheduled" : "followup.execution.failed",
        outcome: canRetry ? "Updated" : "Failed",
        details: canRetry
          ? "Follow-up draft generation failed and a bounded retry was scheduled."
          : "Follow-up draft generation failed after the bounded retry limit.",
        metadata: { errorCode: code, attempt: row.attemptCount },
        now,
      });
    });
  }

  async claimSendJob(now: Date): Promise<FollowUpSendJob | null> {
    return this.prisma.$transaction(async (transaction) => {
      const rows = await transaction.$queryRaw<LockedFollowUp[]>`
        SELECT "id"
        FROM "FollowUp"
        WHERE (
          ("status" IN ('queued', 'retry_pending') AND "scheduledFor" <= ${now})
          OR ("status" = 'sending' AND "leaseUntil" <= ${now})
        )
        ORDER BY "scheduledFor" ASC, "id" ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      `;
      const rowId = rows[0]?.id;
      if (!rowId) return null;
      const row = await transaction.followUp.findFirst({
        where: { id: rowId },
        select: {
          id: true,
          tenantId: true,
          conversationId: true,
          sequenceId: true,
          outboundMessageId: true,
          sequence: {
            select: {
              active: true,
              version: true,
              createdBy: { select: { id: true, userId: true, status: true } },
            },
          },
        },
      });
      if (!row?.sequenceId || !row.outboundMessageId || !row.sequence?.active || !row.sequence.createdBy) {
        await cancelFollowUp(transaction, row?.tenantId ?? "", rowId, now, "invalid_send_reference");
        return null;
      }
      const claimed = await transaction.followUp.updateMany({
        where: {
          id: row.id,
          tenantId: row.tenantId,
          status: { in: ["queued", "retry_pending", "sending"] },
          sequence: { active: true, version: { equals: (await transaction.followUp.findFirstOrThrow({
            where: { id: row.id, tenantId: row.tenantId },
            select: { sequenceVersion: true },
          })).sequenceVersion ?? -1 } },
        },
        data: {
          status: "sending",
          leaseOwner: this.workerId,
          leaseUntil: new Date(now.getTime() + LEASE_MILLISECONDS),
          updatedAt: now,
        },
      });
      if (claimed.count !== 1) return null;
      await writeWorkerAudit(transaction, {
        tenantId: row.tenantId,
        conversationId: row.conversationId,
        followUpId: row.id,
        event: "followup.send.started",
        details: "An approved follow-up was claimed for the outbound sending engine.",
        now,
      });
      return {
        id: row.id,
        tenantId: row.tenantId,
        sequenceId: row.sequenceId,
        conversationId: row.conversationId,
        outboundMessageId: row.outboundMessageId,
        actor: {
          tenantId: row.tenantId,
          membershipId: row.sequence.createdBy.id,
          userId: row.sequence.createdBy.userId,
        },
      };
    });
  }

  async completeSend(job: FollowUpSendJob, now: Date): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      const updated = await transaction.followUp.updateMany({
        where: { id: job.id, tenantId: job.tenantId, status: "sending", leaseOwner: this.workerId },
        data: {
          status: "sent",
          sentAt: now,
          leaseOwner: null,
          leaseUntil: null,
          lastErrorCode: null,
          updatedAt: now,
        },
      });
      if (updated.count === 1) {
        await writeWorkerAudit(transaction, {
          tenantId: job.tenantId,
          conversationId: job.conversationId,
          followUpId: job.id,
          event: "followup.sent",
          outcome: "Updated",
          details: "Gmail accepted the approved follow-up submission.",
          metadata: { outboundMessageId: job.outboundMessageId },
          now,
        });
      }
    });
  }

  async recordSendFailure(job: FollowUpSendJob, errorCode: string, now: Date): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      const outbound = await transaction.outboundMessage.findFirst({
        where: { id: job.outboundMessageId, tenantId: job.tenantId },
        select: { status: true, nextRetryAt: true },
      });
      const state =
        outbound?.status === "retry_pending"
          ? "retry_pending"
          : outbound?.status === "submission_unknown" || outbound?.status === "sending"
            ? "submission_unknown"
            : outbound?.status === "cancelled" || outbound?.status === "blocked"
              ? "cancelled"
              : "failed";
      await transaction.followUp.updateMany({
        where: { id: job.id, tenantId: job.tenantId, status: "sending", leaseOwner: this.workerId },
        data: {
          status: state,
          ...(state === "retry_pending" ? { scheduledFor: outbound?.nextRetryAt ?? now } : {}),
          lastErrorCode: errorCode.slice(0, 100),
          leaseOwner: null,
          leaseUntil: null,
          updatedAt: now,
        },
      });
      await writeWorkerAudit(transaction, {
        tenantId: job.tenantId,
        conversationId: job.conversationId,
        followUpId: job.id,
        event: state === "retry_pending" ? "followup.retry_scheduled" : "followup.execution.failed",
        outcome: state === "retry_pending" ? "Updated" : "Failed",
        details: state === "retry_pending"
          ? "The outbound engine scheduled a bounded provider retry."
          : state === "submission_unknown"
            ? "Provider submission outcome is uncertain; the follow-up will not be resent automatically."
            : "The outbound engine did not accept the follow-up.",
        metadata: { errorCode, outboundStatus: outbound?.status ?? "missing" },
        now,
      });
    });
  }
}

async function cancelFollowUp(
  transaction: Prisma.TransactionClient,
  tenantId: string,
  followUpId: string,
  now: Date,
  reason: string,
): Promise<void> {
  await transaction.followUp.updateMany({
    where: {
      id: followUpId,
      tenantId,
      status: { in: ["scheduled", "queued", "processing", "awaiting_approval", "retry_pending", "sending"] },
    },
    data: {
      status: "cancelled",
      cancellationReason: reason,
      cancelledAt: now,
      leaseOwner: null,
      leaseUntil: null,
      lastErrorCode: reason,
      updatedAt: now,
    },
  });
}

export function followUpActorFromJob(job: FollowUpSendJob | FollowUpExecutionJob): FollowUpActor {
  return job.actor;
}
