import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "../../generated/prisma/client.ts";
import { HttpError } from "../../errors/http-error.ts";
import { getConfiguredPermissions } from "../../auth/permissions.ts";
import type {
  ApprovalActor,
  ApprovalMutationResult,
  ApprovalRecord,
  ApprovalRepository,
} from "./ai-approvals.types.ts";

const approvalSelect = {
  id: true,
  tenantId: true,
  conversationId: true,
  outboundMessageId: true,
  draftVersionId: true,
  status: true,
  action: true,
  approvedDraftHash: true,
  requestedByMembershipId: true,
  decidedByMembershipId: true,
  createdAt: true,
  decidedAt: true,
  draftVersion: {
    select: {
      sourceMessageId: true,
      versionNumber: true,
      subject: true,
      bodyText: true,
      draftHash: true,
      source: true,
    },
  },
  outboundMessage: {
    select: {
      status: true,
      recipientEmailNormalized: true,
      emailAccount: { select: { emailNormalized: true } },
    },
  },
  conversation: {
    select: {
      status: true,
      intent: true,
      urgency: true,
      lead: { select: { name: true, company: true } },
    },
  },
} satisfies Prisma.ApprovalRequestSelect;

interface LockedRow {
  id: string;
}

interface Eligibility {
  reason: string | null;
  conversation: {
    status: string;
    intent: string;
    humanTakeover: boolean;
    emailAccountId: string | null;
    emailAccount: { emailNormalized: string; status: string } | null;
  } | null;
  latestInboundId: string | null;
}

function mapApproval(
  approval: Prisma.ApprovalRequestGetPayload<{
    select: typeof approvalSelect;
  }>,
): ApprovalRecord {
  return {
    id: approval.id,
    tenantId: approval.tenantId,
    conversationId: approval.conversationId,
    outboundMessageId: approval.outboundMessageId,
    draftVersionId: approval.draftVersionId,
    status: approval.status,
    action: approval.action,
    approvedDraftHash: approval.approvedDraftHash,
    requestedByMembershipId: approval.requestedByMembershipId,
    decidedByMembershipId: approval.decidedByMembershipId,
    createdAt: approval.createdAt,
    decidedAt: approval.decidedAt,
    outboundStatus: approval.outboundMessage.status,
    recipientEmail: approval.outboundMessage.recipientEmailNormalized,
    emailAccount: approval.outboundMessage.emailAccount.emailNormalized,
    draft: approval.draftVersion,
    conversation: {
      status: approval.conversation.status,
      intent: approval.conversation.intent,
      urgency: approval.conversation.urgency,
      lead: approval.conversation.lead,
    },
  };
}

function hashDraft(subject: string, bodyText: string): string {
  return createHash("sha256")
    .update(JSON.stringify([subject, bodyText]), "utf8")
    .digest("hex");
}

function nestedResult(metadata: Prisma.JsonValue | null): Record<string, unknown> | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const result = metadata.result;
  return result && typeof result === "object" && !Array.isArray(result)
    ? result as Record<string, unknown>
    : null;
}

async function ensureActor(
  transaction: Prisma.TransactionClient,
  actor: ApprovalActor,
  requiredPermission: string,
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
    !membership ||
    membership.systemRole ||
    membership.roleTenantId !== actor.tenantId ||
    !getConfiguredPermissions(membership.permissions).includes(requiredPermission)
  ) {
    throw new HttpError(403, "Permission denied.");
  }
}

async function eligibility(
  transaction: Prisma.TransactionClient,
  tenantId: string,
  conversationId: string,
  sourceMessageId: string | null,
): Promise<Eligibility> {
  const conversation = await transaction.conversation.findFirst({
    where: { id: conversationId, tenantId },
    select: {
      status: true,
      intent: true,
      humanTakeover: true,
      emailAccountId: true,
      emailAccount: {
        select: { emailNormalized: true, status: true },
      },
    },
  });
  if (!conversation) {
    return { reason: "Conversation not found.", conversation: null, latestInboundId: null };
  }
  const [activeTakeover, latestInbound] = await Promise.all([
    transaction.humanTakeover.findFirst({
      where: { tenantId, conversationId, status: "active" },
      select: { id: true },
    }),
    transaction.emailMessage.findFirst({
      where: { tenantId, conversationId, direction: "inbound" },
      orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
      select: { id: true },
    }),
  ]);
  if (conversation.status !== "open") {
    return { reason: "This conversation is not available for approval.", conversation, latestInboundId: latestInbound?.id ?? null };
  }
  if (conversation.humanTakeover || activeTakeover) {
    return { reason: "Human takeover is active for this conversation.", conversation, latestInboundId: latestInbound?.id ?? null };
  }
  if (!conversation.emailAccount || conversation.emailAccount.status !== "connected") {
    return { reason: "A connected email account is required.", conversation, latestInboundId: latestInbound?.id ?? null };
  }
  if (!sourceMessageId || latestInbound?.id !== sourceMessageId) {
    return { reason: "The draft is stale because a newer inbound message exists.", conversation, latestInboundId: latestInbound?.id ?? null };
  }

  const analysis = await transaction.aiExecution.findFirst({
    where: {
      tenantId,
      conversationId,
      emailMessageId: sourceMessageId,
      pipelineEvents: { some: { step: "intelligence.classification" } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      pipelineEvents: {
        where: { step: "intelligence.classification" },
        orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
        take: 1,
        select: { metadata: true },
      },
    },
  });
  const result = nestedResult(analysis?.pipelineEvents[0]?.metadata ?? null);
  if (!result || typeof result.escalationRequired !== "boolean") {
    return { reason: "Current email intelligence is required.", conversation, latestInboundId: latestInbound?.id ?? null };
  }
  if (
    result.escalationRequired ||
    result.intent === "unknown" ||
    result.intent === "angry_legal"
  ) {
    return { reason: "This message requires human review.", conversation, latestInboundId: latestInbound?.id ?? null };
  }
  return { reason: null, conversation, latestInboundId: latestInbound?.id ?? null };
}

async function lockConversation(
  transaction: Prisma.TransactionClient,
  tenantId: string,
  conversationId: string,
): Promise<boolean> {
  const rows = await transaction.$queryRaw<LockedRow[]>`
    SELECT "id"
    FROM "Conversation"
    WHERE "tenantId" = ${tenantId}::uuid
      AND "id" = ${conversationId}::uuid
    FOR UPDATE
  `;
  return rows.length === 1;
}

async function readApproval(
  transaction: Prisma.TransactionClient,
  tenantId: string,
  approvalId: string,
): Promise<ApprovalRecord | null> {
  const approval = await transaction.approvalRequest.findFirst({
    where: { id: approvalId, tenantId },
    select: approvalSelect,
  });
  return approval ? mapApproval(approval) : null;
}

async function recordAudit(
  transaction: Prisma.TransactionClient,
  input: {
    actor: ApprovalActor;
    conversationId: string;
    approvalId: string;
    draftVersionId: string;
    event: string;
    outcome: "Held_for_approval" | "Updated" | "Dismissed" | "Blocked";
    details: string;
    metadata: Prisma.InputJsonObject;
    now: Date;
  },
): Promise<void> {
  await transaction.auditLog.create({
    data: {
      tenantId: input.actor.tenantId,
      actorType: "user",
      actorMembershipId: input.actor.membershipId,
      conversationId: input.conversationId,
      draftVersionId: input.draftVersionId,
      event: input.event,
      outcome: input.outcome,
      source: "user",
      details: input.details,
      afterMetadata: input.metadata,
      timestamp: input.now,
    },
  });
}

export class PrismaApprovalRepository implements ApprovalRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async submit(
    actor: ApprovalActor,
    draftVersionId: string,
    now: Date,
    expiresAt?: Date,
  ): Promise<ApprovalMutationResult> {
    return this.prisma.$transaction(async (transaction) => {
      await ensureActor(transaction, actor, "ai:replies:submit");
      const draft = await transaction.draftVersion.findFirst({
        where: { id: draftVersionId, tenantId: actor.tenantId },
        select: {
          id: true,
          conversationId: true,
          sourceMessageId: true,
          subject: true,
          bodyText: true,
          draftHash: true,
        },
      });
      if (!draft) return { kind: "notFound" };
      if (!(await lockConversation(transaction, actor.tenantId, draft.conversationId))) {
        return { kind: "notFound" };
      }

      const existing = await transaction.approvalRequest.findFirst({
        where: { tenantId: actor.tenantId, draftVersionId: draft.id },
        select: { id: true, status: true },
      });
      if (existing?.status === "pending") {
        const approval = await readApproval(transaction, actor.tenantId, existing.id);
        return approval ? { kind: "existing", approval } : { kind: "notFound" };
      }
      if (existing) {
        return { kind: "blocked", reason: "This draft version has already been reviewed." };
      }

      const state = await eligibility(
        transaction,
        actor.tenantId,
        draft.conversationId,
        draft.sourceMessageId,
      );
      if (state.reason) return { kind: "blocked", reason: state.reason };
      if (hashDraft(draft.subject, draft.bodyText) !== draft.draftHash) {
        return { kind: "blocked", reason: "The draft integrity check failed." };
      }
      const outbound = await transaction.outboundMessage.findFirst({
        where: {
          tenantId: actor.tenantId,
          draftVersionId: draft.id,
          conversationId: draft.conversationId,
          status: "draft",
        },
        select: { id: true },
      });
      if (!outbound) {
        return { kind: "blocked", reason: "This draft is not available for submission." };
      }
      await transaction.outboundMessage.update({
        where: {
          tenantId_id: { tenantId: actor.tenantId, id: outbound.id },
        },
        data: { status: "pending_approval" },
      });
      const approval = await transaction.approvalRequest.create({
        data: {
          tenantId: actor.tenantId,
          conversationId: draft.conversationId,
          outboundMessageId: outbound.id,
          draftVersionId: draft.id,
          status: "pending",
          requestedByMembershipId: actor.membershipId,
          createdAt: now,
          ...(expiresAt ? { expiresAt } : {}),
        },
        select: { id: true },
      });
      await recordAudit(transaction, {
        actor,
        conversationId: draft.conversationId,
        approvalId: approval.id,
        draftVersionId: draft.id,
        event: "ai.reply.approval.requested",
        outcome: "Held_for_approval",
        details: "An AI reply draft was submitted for human approval.",
        metadata: { approvalId: approval.id, draftVersionId: draft.id, draftHash: draft.draftHash },
        now,
      });
      const persisted = await readApproval(transaction, actor.tenantId, approval.id);
      return persisted ? { kind: "changed", approval: persisted } : { kind: "notFound" };
    });
  }

  async decide(
    actor: ApprovalActor,
    approvalId: string,
    action: "approve" | "dismiss",
    now: Date,
  ): Promise<ApprovalMutationResult> {
    return this.prisma.$transaction(async (transaction) => {
      await ensureActor(transaction, actor, "ai:replies:approve");
      const initial = await transaction.approvalRequest.findFirst({
        where: { id: approvalId, tenantId: actor.tenantId },
        select: { id: true, conversationId: true, status: true, action: true },
      });
      if (!initial) return { kind: "notFound" };
      if (!(await lockConversation(transaction, actor.tenantId, initial.conversationId))) {
        return { kind: "notFound" };
      }
      const approval = await transaction.approvalRequest.findFirst({
        where: { id: approvalId, tenantId: actor.tenantId },
        select: {
          id: true,
          conversationId: true,
          draftVersionId: true,
          outboundMessageId: true,
          status: true,
          action: true,
          draftVersion: {
            select: { sourceMessageId: true, subject: true, bodyText: true, draftHash: true },
          },
        },
      });
      if (!approval) return { kind: "notFound" };
      if (approval.status !== "pending") {
        const idempotent =
          (action === "approve" && approval.status === "approved" && approval.action === "approve") ||
          (action === "dismiss" && approval.status === "rejected" && approval.action === "dismiss");
        const persisted = idempotent
          ? await readApproval(transaction, actor.tenantId, approval.id)
          : null;
        return persisted
          ? { kind: "existing", approval: persisted }
          : { kind: "blocked", reason: "This approval request is no longer pending." };
      }
      const state = await eligibility(
        transaction,
        actor.tenantId,
        approval.conversationId,
        approval.draftVersion.sourceMessageId,
      );
      if (state.reason || hashDraft(approval.draftVersion.subject, approval.draftVersion.bodyText) !== approval.draftVersion.draftHash) {
        await transaction.approvalRequest.update({
          where: { tenantId_id: { tenantId: actor.tenantId, id: approval.id } },
          data: { status: "cancelled", decidedAt: now, decidedByMembershipId: actor.membershipId },
        });
        await transaction.outboundMessage.update({
          where: { tenantId_id: { tenantId: actor.tenantId, id: approval.outboundMessageId } },
          data: { status: "cancelled", cancelledAt: now },
        });
        await recordAudit(transaction, {
          actor,
          conversationId: approval.conversationId,
          approvalId: approval.id,
          draftVersionId: approval.draftVersionId,
          event: "ai.reply.approval.cancelled",
          outcome: "Blocked",
          details: "A stale or invalid reply draft was cancelled before review.",
          metadata: { approvalId: approval.id, draftVersionId: approval.draftVersionId },
          now,
        });
        return { kind: "blocked", reason: state.reason ?? "The draft integrity check failed." };
      }

      const nextStatus = action === "approve" ? "approved" : "rejected";
      await transaction.approvalRequest.update({
        where: { tenantId_id: { tenantId: actor.tenantId, id: approval.id } },
        data: {
          status: nextStatus,
          action,
          approvedDraftHash: action === "approve" ? approval.draftVersion.draftHash : null,
          decidedByMembershipId: actor.membershipId,
          decidedAt: now,
        },
      });
      await transaction.outboundMessage.update({
        where: { tenantId_id: { tenantId: actor.tenantId, id: approval.outboundMessageId } },
        data: {
          status: action === "approve" ? "approved" : "cancelled",
          ...(action === "dismiss" ? { cancelledAt: now } : {}),
        },
      });
      await recordAudit(transaction, {
        actor,
        conversationId: approval.conversationId,
        approvalId: approval.id,
        draftVersionId: approval.draftVersionId,
        event: action === "approve" ? "ai.reply.approval.approved" : "ai.reply.approval.dismissed",
        outcome: action === "approve" ? "Updated" : "Dismissed",
        details: action === "approve"
          ? "A human approved the exact reply draft version. No email was sent."
          : "A human dismissed the reply draft. No email was sent.",
        metadata: {
          approvalId: approval.id,
          draftVersionId: approval.draftVersionId,
          approvedDraftHash: action === "approve" ? approval.draftVersion.draftHash : null,
        },
        now,
      });
      const persisted = await readApproval(transaction, actor.tenantId, approval.id);
      return persisted ? { kind: "changed", approval: persisted } : { kind: "notFound" };
    });
  }

  async requestChanges(
    actor: ApprovalActor,
    approvalId: string,
    changes: { subject: string; bodyText: string },
    now: Date,
  ): Promise<ApprovalMutationResult> {
    return this.prisma.$transaction(async (transaction) => {
      await ensureActor(transaction, actor, "ai:replies:approve");
      const initial = await transaction.approvalRequest.findFirst({
        where: { id: approvalId, tenantId: actor.tenantId },
        select: { id: true, conversationId: true },
      });
      if (!initial) return { kind: "notFound" };
      if (!(await lockConversation(transaction, actor.tenantId, initial.conversationId))) {
        return { kind: "notFound" };
      }
      const approval = await transaction.approvalRequest.findFirst({
        where: { id: approvalId, tenantId: actor.tenantId },
        select: {
          id: true,
          conversationId: true,
          outboundMessageId: true,
          draftVersionId: true,
          status: true,
          draftVersion: {
            select: {
              sourceMessageId: true,
              versionNumber: true,
              subject: true,
              bodyText: true,
              draftHash: true,
              source: true,
            },
          },
          outboundMessage: {
            select: {
              emailAccountId: true,
              recipientEmailNormalized: true,
            },
          },
        },
      });
      if (!approval) return { kind: "notFound" };
      if (approval.status !== "pending") {
        return { kind: "blocked", reason: "This approval request is no longer pending." };
      }
      if (
        approval.draftVersion.subject === changes.subject &&
        approval.draftVersion.bodyText === changes.bodyText
      ) {
        return { kind: "blocked", reason: "The edited draft must change its subject or body." };
      }
      const state = await eligibility(
        transaction,
        actor.tenantId,
        approval.conversationId,
        approval.draftVersion.sourceMessageId,
      );
      if (state.reason || hashDraft(approval.draftVersion.subject, approval.draftVersion.bodyText) !== approval.draftVersion.draftHash) {
        return { kind: "blocked", reason: state.reason ?? "The draft integrity check failed." };
      }
      const account = await transaction.emailAccount.findFirst({
        where: {
          tenantId: actor.tenantId,
          id: approval.outboundMessage.emailAccountId,
          status: "connected",
        },
        select: { emailNormalized: true },
      });
      if (!account) return { kind: "blocked", reason: "A connected email account is required." };
      const nextHash = hashDraft(changes.subject, changes.bodyText);
      const duplicate = await transaction.draftVersion.findFirst({
        where: {
          tenantId: actor.tenantId,
          conversationId: approval.conversationId,
          sourceMessageId: approval.draftVersion.sourceMessageId,
          draftHash: nextHash,
        },
        select: { id: true },
      });
      if (duplicate) {
        return { kind: "blocked", reason: "An identical version already exists for this message." };
      }
      const maxVersion = await transaction.draftVersion.aggregate({
        where: { tenantId: actor.tenantId, conversationId: approval.conversationId },
        _max: { versionNumber: true },
      });

      const newDraft = await transaction.draftVersion.create({
        data: {
          tenantId: actor.tenantId,
          conversationId: approval.conversationId,
          sourceMessageId: approval.draftVersion.sourceMessageId,
          versionNumber: (maxVersion._max.versionNumber ?? 0) + 1,
          subject: changes.subject,
          bodyText: changes.bodyText,
          draftHash: nextHash,
          source: "human_edit",
          createdByMembershipId: actor.membershipId,
          createdAt: now,
        },
        select: { id: true, versionNumber: true },
      });
      const emailMessage = await transaction.emailMessage.create({
        data: {
          tenantId: actor.tenantId,
          conversationId: approval.conversationId,
          emailAccountId: approval.outboundMessage.emailAccountId,
          direction: "outbound",
          fromEmailNormalized: account.emailNormalized,
          toEmailNormalized: approval.outboundMessage.recipientEmailNormalized,
          subject: changes.subject,
          bodyText: changes.bodyText,
          status: "draft",
          untrustedContent: true,
          createdAt: now,
        },
        select: { id: true },
      });
      const outboundMessage = await transaction.outboundMessage.create({
        data: {
          tenantId: actor.tenantId,
          conversationId: approval.conversationId,
          emailMessageId: emailMessage.id,
          draftVersionId: newDraft.id,
          emailAccountId: approval.outboundMessage.emailAccountId,
          recipientEmailNormalized: approval.outboundMessage.recipientEmailNormalized,
          status: "pending_approval",
          idempotencyKey: `human-edit:${newDraft.id}`,
          createdAt: now,
        },
        select: { id: true },
      });
      await transaction.approvalRequest.update({
        where: { tenantId_id: { tenantId: actor.tenantId, id: approval.id } },
        data: {
          status: "rejected",
          action: "edit",
          decidedByMembershipId: actor.membershipId,
          decidedAt: now,
        },
      });
      await transaction.outboundMessage.update({
        where: { tenantId_id: { tenantId: actor.tenantId, id: approval.outboundMessageId } },
        data: { status: "cancelled", cancelledAt: now },
      });
      const nextApproval = await transaction.approvalRequest.create({
        data: {
          tenantId: actor.tenantId,
          conversationId: approval.conversationId,
          outboundMessageId: outboundMessage.id,
          draftVersionId: newDraft.id,
          status: "pending",
          requestedByMembershipId: actor.membershipId,
          createdAt: now,
        },
        select: { id: true },
      });
      await recordAudit(transaction, {
        actor,
        conversationId: approval.conversationId,
        approvalId: approval.id,
        draftVersionId: newDraft.id,
        event: "ai.reply.approval.changes_requested",
        outcome: "Held_for_approval",
        details: "A human edited the reply draft and submitted a new immutable version for approval.",
        metadata: {
          previousApprovalId: approval.id,
          previousDraftVersionId: approval.draftVersionId,
          newApprovalId: nextApproval.id,
          newDraftVersionId: newDraft.id,
          versionNumber: newDraft.versionNumber,
          draftHash: nextHash,
        },
        now,
      });
      const persisted = await readApproval(transaction, actor.tenantId, nextApproval.id);
      return persisted ? { kind: "changed", approval: persisted } : { kind: "notFound" };
    });
  }

  async get(tenantId: string, approvalId: string): Promise<ApprovalRecord | null> {
    const approval = await this.prisma.approvalRequest.findFirst({
      where: { id: approvalId, tenantId },
      select: approvalSelect,
    });
    return approval ? mapApproval(approval) : null;
  }

  async list(
    tenantId: string,
    status: Parameters<ApprovalRepository["list"]>[1],
    page: number,
    limit: number,
    conversationId?: string,
  ): Promise<{ approvals: ApprovalRecord[]; total: number }> {
    const where: Prisma.ApprovalRequestWhereInput = {
      tenantId,
      ...(status ? { status } : { status: "pending" }),
      ...(conversationId ? { conversationId } : {}),
    };
    const [approvals, total] = await this.prisma.$transaction([
      this.prisma.approvalRequest.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * limit,
        take: limit,
        select: approvalSelect,
      }),
      this.prisma.approvalRequest.count({ where }),
    ]);
    return { approvals: approvals.map(mapApproval), total };
  }
}
