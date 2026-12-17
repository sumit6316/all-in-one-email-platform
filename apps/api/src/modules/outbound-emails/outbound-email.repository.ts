import { createHash } from "node:crypto";
import {
  Prisma,
  type IntentCategory,
  type PrismaClient,
} from "../../generated/prisma/client.ts";
import { HttpError } from "../../errors/http-error.ts";
import { scheduleFollowUpAfterAcceptance } from "../follow-ups/follow-up-scheduler.repository.ts";
import { getConfiguredPermissions } from "../../auth/permissions.ts";
import type {
  OutboundActor,
  OutboundClaimResult,
  OutboundEmailCandidate,
  OutboundFailureKind,
  OutboundListQuery,
  OutboundMessageSummary,
  OutboundRepository,
} from "./outbound-email.types.ts";

const candidateSelect = {
  id: true,
  tenantId: true,
  conversationId: true,
  emailMessageId: true,
  draftVersionId: true,
  emailAccountId: true,
  recipientEmailNormalized: true,
  status: true,
  providerMessageId: true,
  submittedAt: true,
  retryCount: true,
  nextRetryAt: true,
  blockedReason: true,
  createdAt: true,
  updatedAt: true,
  emailAccount: {
    select: { emailNormalized: true, provider: true, status: true },
  },
  draftVersion: {
    select: {
      sourceMessageId: true,
      subject: true,
      bodyText: true,
      draftHash: true,
      sourceMessage: {
        select: {
          id: true,
          emailAccountId: true,
          fromEmailNormalized: true,
          direction: true,
          status: true,
          providerMessageId: true,
          providerThreadId: true,
        },
      },
    },
  },
  emailMessage: {
    select: {
      id: true,
      emailAccountId: true,
      direction: true,
      fromEmailNormalized: true,
      toEmailNormalized: true,
      subject: true,
      bodyText: true,
      providerThreadId: true,
      status: true,
    },
  },
  approvalRequest: {
    select: {
      status: true,
      action: true,
      approvedDraftHash: true,
      expiresAt: true,
    },
  },
  conversation: {
    select: {
      emailAccountId: true,
      status: true,
      humanTakeover: true,
      providerThreadId: true,
      humanTakeovers: {
        where: { status: "active" as const },
        take: 1,
        select: { id: true },
      },
    },
  },
} satisfies Prisma.OutboundMessageSelect;

const summarySelect = {
  id: true,
  conversationId: true,
  emailAccountId: true,
  recipientEmailNormalized: true,
  status: true,
  providerMessageId: true,
  lastProviderResponseCode: true,
  submittedAt: true,
  retryCount: true,
  nextRetryAt: true,
  blockedReason: true,
  createdAt: true,
  updatedAt: true,
  draftVersion: { select: { subject: true } },
} satisfies Prisma.OutboundMessageSelect;

interface LockedRow {
  id: string;
}

const DAILY_GMAIL_SEND_LIMIT = 10;
const KOLKATA_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const intentCategories: readonly IntentCategory[] = [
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
];

function hashDraft(subject: string, bodyText: string): string {
  return createHash("sha256")
    .update(JSON.stringify([subject, bodyText]), "utf8")
    .digest("hex");
}

function toCandidate(
  message: Prisma.OutboundMessageGetPayload<{ select: typeof candidateSelect }>,
): OutboundEmailCandidate {
  return {
    id: message.id,
    tenantId: message.tenantId,
    conversationId: message.conversationId,
    emailMessageId: message.emailMessageId,
    draftVersionId: message.draftVersionId,
    emailAccountId: message.emailAccountId,
    recipientEmailNormalized: message.recipientEmailNormalized,
    status: message.status,
    providerMessageId: message.providerMessageId,
    submittedAt: message.submittedAt,
    retryCount: message.retryCount,
    nextRetryAt: message.nextRetryAt,
    blockedReason: message.blockedReason,
    createdAt: message.createdAt,
    updatedAt: message.updatedAt,
    emailAccount: message.emailAccount,
    draftVersion: {
      sourceMessageId: message.draftVersion.sourceMessageId,
      subject: message.draftVersion.subject,
      bodyText: message.draftVersion.bodyText,
      draftHash: message.draftVersion.draftHash,
    },
    emailMessage: message.emailMessage,
    sourceMessage: message.draftVersion.sourceMessage,
    approvalRequest: message.approvalRequest,
    conversation: {
      emailAccountId: message.conversation.emailAccountId,
      status: message.conversation.status,
      humanTakeover: message.conversation.humanTakeover,
      providerThreadId: message.conversation.providerThreadId,
      activeTakeover: message.conversation.humanTakeovers.length > 0,
    },
  };
}

function toSummary(
  message: Prisma.OutboundMessageGetPayload<{ select: typeof summarySelect }>,
): OutboundMessageSummary {
  return {
    id: message.id,
    conversationId: message.conversationId,
    emailAccountId: message.emailAccountId,
    recipientEmail: message.recipientEmailNormalized,
    status: message.status,
    providerMessageId: message.providerMessageId,
    lastProviderResponseCode: message.lastProviderResponseCode,
    submittedAt: message.submittedAt?.toISOString() ?? null,
    retryCount: message.retryCount,
    nextRetryAt: message.nextRetryAt?.toISOString() ?? null,
    blockedReason: message.blockedReason,
    subject: message.draftVersion.subject,
    createdAt: message.createdAt.toISOString(),
    updatedAt: message.updatedAt.toISOString(),
  };
}

async function ensureActor(
  transaction: Prisma.TransactionClient,
  actor: OutboundActor,
  requiredPermission: string,
): Promise<void> {
  const rows = await transaction.$queryRaw<Array<{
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
    FOR SHARE OF m, t, u
  `;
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

async function lockOutbound(
  transaction: Prisma.TransactionClient,
  tenantId: string,
  messageId: string,
): Promise<boolean> {
  const rows = await transaction.$queryRaw<LockedRow[]>`
    SELECT "id"
    FROM "OutboundMessage"
    WHERE "tenantId" = ${tenantId}::uuid
      AND "id" = ${messageId}::uuid
    FOR UPDATE
  `;
  return rows.length === 1;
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

async function readCandidate(
  transaction: Prisma.TransactionClient,
  tenantId: string,
  messageId: string,
): Promise<OutboundEmailCandidate | null> {
  const message = await transaction.outboundMessage.findFirst({
    where: { id: messageId, tenantId },
    select: candidateSelect,
  });
  return message ? toCandidate(message) : null;
}

async function audit(
  transaction: Prisma.TransactionClient,
  input: {
    tenantId: string;
    conversationId: string;
    outboundMessageId: string;
    draftVersionId: string;
    actor: "user" | "provider";
    membershipId?: string;
    event: string;
    outcome: "Updated" | "Blocked" | "Sent" | "Failed";
    source: "user" | "provider";
    details: string;
    metadata: Prisma.InputJsonObject;
    now: Date;
  },
): Promise<void> {
  await transaction.auditLog.create({
    data: {
      tenantId: input.tenantId,
      conversationId: input.conversationId,
      outboundMessageId: input.outboundMessageId,
      draftVersionId: input.draftVersionId,
      actorType: input.actor,
      ...(input.membershipId ? { actorMembershipId: input.membershipId } : {}),
      ...(input.actor === "provider" ? { actorExternalId: "gmail" } : {}),
      event: input.event,
      outcome: input.outcome,
      source: input.source,
      details: input.details,
      afterMetadata: input.metadata,
      timestamp: input.now,
    },
  });
}

function blocked(reason: string, safeCode: string): OutboundClaimResult {
  return { kind: "blocked", reason, safeCode };
}

async function recordGateBlock(
  transaction: Prisma.TransactionClient,
  actor: OutboundActor,
  message: OutboundEmailCandidate,
  reason: string,
  safeCode: string,
  now: Date,
): Promise<OutboundClaimResult> {
  await transaction.outboundMessage.update({
    where: {
      tenantId_id: { tenantId: actor.tenantId, id: message.id },
    },
    data: { blockedReason: safeCode },
  });
  await audit(transaction, {
    tenantId: actor.tenantId,
    conversationId: message.conversationId,
    outboundMessageId: message.id,
    draftVersionId: message.draftVersionId,
    actor: "user",
    membershipId: actor.membershipId,
    event: "outbound.send.blocked",
    outcome: "Blocked",
    source: "user",
    details: "The outbound reply was blocked by a final safety check.",
    metadata: { safeCode },
    now,
  });
  return blocked(reason, safeCode);
}

async function hasRequiredClassification(
  transaction: Prisma.TransactionClient,
  tenantId: string,
  conversationId: string,
  sourceMessageId: string,
): Promise<boolean> {
  const execution = await transaction.aiExecution.findFirst({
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
  const metadata = execution?.pipelineEvents[0]?.metadata;
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return false;
  const result = metadata.result;
  if (!result || typeof result !== "object" || Array.isArray(result)) return false;
  const escalationRequired = result.escalationRequired;
  const intent = result.intent;
  const allowedIntent =
    typeof intent === "string"
      ? intentCategories.find((category) => category === intent)
      : undefined;
  if (
    escalationRequired === false &&
    allowedIntent &&
    allowedIntent !== "unknown" &&
    allowedIntent !== "angry_legal"
  ) {
    const intentRule = await transaction.intentRule.findUnique({
      where: {
        tenantId_intent: {
          tenantId,
          intent: allowedIntent,
        },
      },
      select: { mode: true },
    });
    return intentRule?.mode !== "human_escalation_required";
  }
  return false;
}

async function finalEligibility(
  transaction: Prisma.TransactionClient,
  actor: OutboundActor,
  message: OutboundEmailCandidate,
  now: Date,
): Promise<OutboundClaimResult | null> {
  if (
    message.conversation.emailAccountId !== message.emailAccountId ||
    message.emailMessage.emailAccountId !== message.emailAccountId ||
    message.emailMessage.direction !== "outbound" ||
    message.emailMessage.status !== "draft" ||
    message.emailMessage.fromEmailNormalized !== message.emailAccount.emailNormalized ||
    message.emailMessage.toEmailNormalized !== message.recipientEmailNormalized ||
    message.emailMessage.subject !== message.draftVersion.subject ||
    message.emailMessage.bodyText !== message.draftVersion.bodyText ||
    message.emailAccount.provider !== "gmail" ||
    message.emailAccount.status !== "connected"
  ) {
    return recordGateBlock(
      transaction,
      actor,
      message,
      "A connected Gmail account is required.",
      "gmail_account_unavailable",
      now,
    );
  }
  if (
    message.conversation.status !== "open" ||
    message.conversation.humanTakeover ||
    message.conversation.activeTakeover
  ) {
    return recordGateBlock(
      transaction,
      actor,
      message,
      "The conversation is not eligible for outbound sending.",
      "conversation_not_sendable",
      now,
    );
  }
  if (
    !message.approvalRequest ||
    message.approvalRequest.status !== "approved" ||
    message.approvalRequest.action !== "approve" ||
    message.approvalRequest.approvedDraftHash !== message.draftVersion.draftHash ||
    (message.approvalRequest.expiresAt !== null &&
      message.approvalRequest.expiresAt <= now) ||
    hashDraft(message.draftVersion.subject, message.draftVersion.bodyText) !==
      message.draftVersion.draftHash
  ) {
    return recordGateBlock(
      transaction,
      actor,
      message,
      "A current approval for this exact reply draft is required.",
      "approval_invalid",
      now,
    );
  }
  const source = message.sourceMessage;
  if (
    !source ||
    source.id !== message.draftVersion.sourceMessageId ||
    source.emailAccountId !== message.emailAccountId ||
    source.direction !== "inbound" ||
    source.status !== "received" ||
    source.fromEmailNormalized !== message.recipientEmailNormalized ||
    !source.providerMessageId ||
    !source.providerThreadId ||
    source.providerThreadId !== message.conversation.providerThreadId
  ) {
    return recordGateBlock(
      transaction,
      actor,
      message,
      "The original Gmail message or thread is unavailable.",
      "source_message_unavailable",
      now,
    );
  }
  const latestInbound = await transaction.emailMessage.findFirst({
    where: {
      tenantId: actor.tenantId,
      conversationId: message.conversationId,
      direction: "inbound",
    },
    orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });
  if (latestInbound?.id !== source.id) {
    return recordGateBlock(
      transaction,
      actor,
      message,
      "The reply draft is stale because a newer inbound message exists.",
      "source_message_stale",
      now,
    );
  }
  if (
    !(await hasRequiredClassification(
      transaction,
      actor.tenantId,
      message.conversationId,
      source.id,
    ))
  ) {
    return recordGateBlock(
      transaction,
      actor,
      message,
      "Current email safety classification is required before sending.",
      "classification_required",
      now,
    );
  }
  const controlRows = await transaction.$queryRaw<
    Array<{ state: string; sendingPaused: boolean }>
  >`
    SELECT "state", "sendingPaused"
    FROM "SystemControl"
    WHERE "tenantId" = ${actor.tenantId}::uuid
    FOR SHARE
  `;
  const controls = controlRows[0];
  if (!controls || controls.state !== "running" || controls.sendingPaused) {
    return recordGateBlock(
      transaction,
      actor,
      message,
      "Outbound sending is paused for this tenant.",
      "tenant_sending_paused",
      now,
    );
  }
  const suppression = await transaction.suppressionEntry.findFirst({
    where: {
      tenantId: actor.tenantId,
      emailNormalized: message.recipientEmailNormalized,
      active: true,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    select: { id: true },
  });
  await transaction.suppressionCheck.create({
    data: {
      tenantId: actor.tenantId,
      outboundMessageId: message.id,
      emailNormalized: message.recipientEmailNormalized,
      result: suppression ? "blocked" : "allowed",
      matchedSuppressionEntryId: suppression?.id ?? null,
      checkedAt: now,
    },
  });
  if (suppression) {
    return recordGateBlock(
      transaction,
      actor,
      message,
      "The recipient is suppressed and cannot receive this reply.",
      "recipient_suppressed",
      now,
    );
  }
  const followUp = await transaction.followUp.findFirst({
    where: { tenantId: actor.tenantId, outboundMessageId: message.id },
    select: {
      status: true,
      sequenceId: true,
      sequenceVersion: true,
      sequence: { select: { active: true, version: true } },
    },
  });
  if (
    followUp &&
    (
      followUp.status !== "sending" ||
      !followUp.sequenceId ||
      followUp.sequenceVersion === null ||
      !followUp.sequence?.active ||
      followUp.sequence.version !== followUp.sequenceVersion
    )
  ) {
    return {
      kind: "conflict",
      reason: "The follow-up is not currently claimed by its scheduled worker.",
    };
  }
  return null;
}

export class PrismaOutboundEmailRepository implements OutboundRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async getForSend(
    tenantId: string,
    messageId: string,
  ): Promise<OutboundEmailCandidate | null> {
    const message = await this.prisma.outboundMessage.findFirst({
      where: { id: messageId, tenantId },
      select: candidateSelect,
    });
    return message ? toCandidate(message) : null;
  }

  async getSummary(
    tenantId: string,
    messageId: string,
  ): Promise<OutboundMessageSummary | null> {
    const message = await this.prisma.outboundMessage.findFirst({
      where: { id: messageId, tenantId },
      select: summarySelect,
    });
    return message ? toSummary(message) : null;
  }

  async list(tenantId: string, query: OutboundListQuery) {
    const where: Prisma.OutboundMessageWhereInput = {
      tenantId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.conversationId ? { conversationId: query.conversationId } : {}),
    };
    const [messages, total] = await this.prisma.$transaction([
      this.prisma.outboundMessage.findMany({
        where,
        select: summarySelect,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.outboundMessage.count({ where }),
    ]);
    return { messages: messages.map(toSummary), total };
  }

  async claim(
    actor: OutboundActor,
    messageId: string,
    now: Date,
    mode: "send" | "retry",
  ): Promise<OutboundClaimResult> {
    return this.prisma.$transaction(async (transaction) => {
      await ensureActor(transaction, actor, "outbound:send");
      if (mode === "retry") {
        await ensureActor(transaction, actor, "outbound:retry");
      }
      if (!(await lockOutbound(transaction, actor.tenantId, messageId))) {
        return { kind: "notFound" };
      }
      const current = await readCandidate(transaction, actor.tenantId, messageId);
      if (!current) return { kind: "notFound" };
      if (current.status === "provider_submitted" || current.status === "delivered") {
        return { kind: "alreadySubmitted", message: current };
      }
      if (current.status === "sending" || current.status === "submission_unknown") {
        return {
          kind: "conflict",
          reason: "This submission must be reconciled before it can be sent again.",
        };
      }
      if (mode === "send" && current.status !== "approved") {
        return { kind: "conflict", reason: "Only an approved reply can be sent." };
      }
      if (mode === "retry") {
        if (current.status !== "retry_pending") {
          return { kind: "conflict", reason: "This outbound message is not eligible for retry." };
        }
        if (current.nextRetryAt && current.nextRetryAt > now) {
          return { kind: "conflict", reason: "The provider retry delay has not elapsed." };
        }
        if (current.retryCount >= 3) {
          return { kind: "conflict", reason: "The outbound retry limit has been reached." };
        }
      }
      if (!(await lockConversation(transaction, actor.tenantId, current.conversationId))) {
        return { kind: "notFound" };
      }
      const message = await readCandidate(transaction, actor.tenantId, messageId);
      if (!message) return { kind: "notFound" };
      const gate = await finalEligibility(transaction, actor, message, now);
      if (gate) return gate;

      const dailyLockKey = `outbound-daily:${actor.tenantId}:${message.emailAccountId}`;
      await transaction.$executeRaw`
        SELECT pg_advisory_xact_lock(hashtextextended(${dailyLockKey}, 0))
      `;
      const dayStart = new Date(
        Math.floor((now.getTime() + KOLKATA_OFFSET_MS) / DAY_MS) * DAY_MS - KOLKATA_OFFSET_MS,
      );
      const dayEnd = new Date(dayStart.getTime() + DAY_MS);
      const dailyCount = await transaction.outboundMessage.count({
        where: {
          tenantId: actor.tenantId,
          emailAccountId: message.emailAccountId,
          OR: [
            {
              status: { in: ["provider_submitted", "delivered"] },
              submittedAt: { gte: dayStart, lt: dayEnd },
            },
            { status: { in: ["sending", "submission_unknown"] } },
          ],
        },
      });
      if (dailyCount >= DAILY_GMAIL_SEND_LIMIT) {
        return recordGateBlock(
          transaction,
          actor,
          message,
          "The daily limit of 10 sends for this Gmail account has been reached (Asia/Kolkata).",
          "daily_send_limit",
          now,
        );
      }

      await transaction.outboundMessage.update({
        where: { tenantId_id: { tenantId: actor.tenantId, id: message.id } },
        data: {
          status: "sending",
          blockedReason: null,
          retryPendingAt: null,
          nextRetryAt: null,
          ...(mode === "retry" ? { retryCount: { increment: 1 } } : {}),
          updatedAt: now,
        },
      });
      await audit(transaction, {
        tenantId: actor.tenantId,
        conversationId: message.conversationId,
        outboundMessageId: message.id,
        draftVersionId: message.draftVersionId,
        actor: "user",
        membershipId: actor.membershipId,
        event: mode === "retry" ? "outbound.send.retry_started" : "outbound.send.started",
        outcome: "Updated",
        source: "user",
        details: "An approved reply was claimed for Gmail submission.",
        metadata: { attempt: message.retryCount + (mode === "retry" ? 2 : 1) },
        now,
      });
      const claimed = await readCandidate(transaction, actor.tenantId, messageId);
      return claimed ? { kind: "claimed", message: claimed } : { kind: "notFound" };
    });
  }

  async markSubmitted(
    actor: OutboundActor,
    messageId: string,
    provider: { messageId: string; threadId: string },
    now: Date,
  ): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      const updated = await transaction.outboundMessage.updateMany({
        where: {
          id: messageId,
          tenantId: actor.tenantId,
          status: { in: ["sending", "submission_unknown"] },
        },
        data: {
          status: "provider_submitted",
          providerMessageId: provider.messageId,
          lastProviderResponseCode: "200",
          submittedAt: now,
          submissionUnknownAt: null,
          nextRetryAt: null,
          retryPendingAt: null,
          blockedReason: null,
        },
      });
      if (updated.count !== 1) {
        throw new HttpError(409, "The outbound submission state changed unexpectedly.");
      }
      const message = await transaction.outboundMessage.findFirstOrThrow({
        where: { id: messageId, tenantId: actor.tenantId },
        select: { conversationId: true, draftVersionId: true, emailMessageId: true },
      });
      await transaction.emailMessage.update({
        where: { tenantId_id: { tenantId: actor.tenantId, id: message.emailMessageId } },
        data: {
          status: "sent",
          providerMessageId: provider.messageId,
          providerThreadId: provider.threadId,
          sentAt: now,
        },
      });
      await audit(transaction, {
        tenantId: actor.tenantId,
        conversationId: message.conversationId,
        outboundMessageId: messageId,
        draftVersionId: message.draftVersionId,
        actor: "provider",
        event: "outbound.send.provider_submitted",
        outcome: "Sent",
        source: "provider",
        details: "Gmail accepted the approved reply for submission.",
        metadata: { providerMessageId: provider.messageId },
        now,
      });
      await scheduleFollowUpAfterAcceptance(
        transaction,
        actor.tenantId,
        messageId,
        now,
      );
    });
  }

  async markFailure(
    actor: OutboundActor,
    messageId: string,
    failure: {
      kind: OutboundFailureKind;
      safeCode: string;
      retryAt?: Date;
      providerResponseCode?: string;
    },
    now: Date,
  ): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      const current = await transaction.outboundMessage.findFirst({
        where: { id: messageId, tenantId: actor.tenantId, status: "sending" },
        select: { conversationId: true, draftVersionId: true, emailMessageId: true },
      });
      if (!current) return;
      const nextStatus =
        failure.kind === "scope_required"
          ? "approved"
          : failure.kind;
      await transaction.outboundMessage.update({
        where: { tenantId_id: { tenantId: actor.tenantId, id: messageId } },
        data: {
          status: nextStatus,
          blockedReason: failure.safeCode,
          lastProviderResponseCode: failure.providerResponseCode ?? null,
          submissionUnknownAt:
            failure.kind === "submission_unknown" ? now : null,
          retryPendingAt: failure.kind === "retry_pending" ? now : null,
          nextRetryAt:
            failure.kind === "retry_pending" ? failure.retryAt ?? now : null,
          ...(failure.kind === "failed" ? { nextRetryAt: null } : {}),
        },
      });
      if (failure.kind === "failed") {
        await transaction.emailMessage.update({
          where: { tenantId_id: { tenantId: actor.tenantId, id: current.emailMessageId } },
          data: { status: "failed" },
        });
      }
      await audit(transaction, {
        tenantId: actor.tenantId,
        conversationId: current.conversationId,
        outboundMessageId: messageId,
        draftVersionId: current.draftVersionId,
        actor: "provider",
        event: `outbound.send.${failure.kind}`,
        outcome: failure.kind === "failed" ? "Failed" : "Blocked",
        source: "provider",
        details:
          failure.kind === "submission_unknown"
            ? "Gmail submission outcome is uncertain; automatic retry is disabled."
            : "Gmail did not accept the outbound reply.",
        metadata: {
          safeCode: failure.safeCode,
          status: nextStatus,
          providerResponseCode: failure.providerResponseCode ?? null,
        },
        now,
      });
    });
  }

  async beginReconciliation(
    actor: OutboundActor,
    messageId: string,
    now: Date,
    staleBefore: Date,
  ): Promise<OutboundClaimResult> {
    return this.prisma.$transaction(async (transaction) => {
      await ensureActor(transaction, actor, "outbound:reconcile");
      await ensureActor(transaction, actor, "outbound:read");
      if (!(await lockOutbound(transaction, actor.tenantId, messageId))) {
        return { kind: "notFound" };
      }
      const message = await readCandidate(transaction, actor.tenantId, messageId);
      if (!message) return { kind: "notFound" };
      if (message.status === "provider_submitted" || message.status === "delivered") {
        return { kind: "alreadySubmitted", message };
      }
      if (message.status === "sending") {
        if (message.updatedAt > staleBefore) {
          return {
            kind: "conflict",
            reason: "The Gmail submission is still in progress.",
          };
        }
        await transaction.outboundMessage.update({
          where: { tenantId_id: { tenantId: actor.tenantId, id: message.id } },
          data: { status: "submission_unknown", submissionUnknownAt: now },
        });
        await audit(transaction, {
          tenantId: actor.tenantId,
          conversationId: message.conversationId,
          outboundMessageId: message.id,
          draftVersionId: message.draftVersionId,
          actor: "user",
          membershipId: actor.membershipId,
          event: "outbound.send.stale_claim_reconciled",
          outcome: "Updated",
          source: "user",
          details: "A stale sending claim was moved to reconciliation.",
          metadata: { status: "submission_unknown" },
          now,
        });
      } else if (message.status !== "submission_unknown") {
        return {
          kind: "conflict",
          reason: "Only uncertain submissions can be reconciled.",
        };
      }
      return { kind: "claimed", message: { ...message, status: "submission_unknown" } };
    });
  }
}
