import { Prisma } from "../../generated/prisma/client.ts";

type FollowUpTransaction = Prisma.TransactionClient;

export async function cancelPendingFollowUps(
  transaction: FollowUpTransaction,
  tenantId: string,
  now: Date,
  reason: string,
  filter: { conversationId?: string; sequenceId?: string; emailAccountId?: string },
): Promise<number> {
  const rows = await transaction.followUp.findMany({
    where: {
      tenantId,
      ...(filter.conversationId ? { conversationId: filter.conversationId } : {}),
      ...(filter.sequenceId ? { sequenceId: filter.sequenceId } : {}),
      ...(filter.emailAccountId ? { emailAccountId: filter.emailAccountId } : {}),
      status: { in: ["scheduled", "queued", "processing", "awaiting_approval", "retry_pending"] },
    },
    select: { id: true, conversationId: true, outboundMessageId: true },
  });
  let cancelled = 0;
  for (const row of rows) {
    const updated = await transaction.followUp.updateMany({
      where: {
        id: row.id,
        tenantId,
        status: { in: ["scheduled", "queued", "processing", "awaiting_approval", "retry_pending"] },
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
    if (updated.count !== 1) continue;
    cancelled += 1;
    if (row.outboundMessageId) {
      await transaction.approvalRequest.updateMany({
        where: {
          tenantId,
          outboundMessageId: row.outboundMessageId,
          status: "pending",
        },
        data: { status: "cancelled", decidedAt: now },
      });
      await transaction.outboundMessage.updateMany({
        where: {
          id: row.outboundMessageId,
          tenantId,
          status: { in: ["draft", "pending_approval", "approved", "retry_pending"] },
        },
        data: { status: "cancelled", cancelledAt: now },
      });
    }
    await transaction.auditLog.create({
      data: {
        tenantId,
        actorType: "worker",
        actorExternalId: "follow-up-cancellation",
        conversationId: row.conversationId,
        event: "followup.cancelled",
        outcome: "Cancelled",
        source: "worker",
        details: "Pending follow-up cancelled after an eligibility condition changed.",
        afterMetadata: { followUpId: row.id, reason },
        timestamp: now,
      },
    });
  }
  return cancelled;
}
