import { createHash, randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "../../generated/prisma/client.ts";
import { HttpError } from "../../errors/http-error.ts";
import { getConfiguredPermissions } from "../../auth/permissions.ts";
import type {
  DraftClaim,
  DraftRecord,
  ReplyDraftContext,
  ReplyDraftRepository,
  ReplyGenerationOutput,
  ReplyCitation,
  ReplyTone,
} from "./ai-reply-drafting.types.ts";

const messageSelect = {
  id: true,
  direction: true,
  fromEmailNormalized: true,
  toEmailNormalized: true,
  subject: true,
  bodyText: true,
  status: true,
  receivedAt: true,
  sentAt: true,
  createdAt: true,
} satisfies Prisma.EmailMessageSelect;

const conversationSelect = {
  id: true,
  tenantId: true,
  leadId: true,
  status: true,
  intent: true,
  urgency: true,
  summary: true,
  humanTakeover: true,
  lead: {
    select: {
      name: true,
      emailNormalized: true,
      company: true,
      role: true,
    },
  },
  emailAccount: {
    select: {
      id: true,
      emailNormalized: true,
      status: true,
    },
  },
} satisfies Prisma.ConversationSelect;

const draftSelect = {
  id: true,
  tenantId: true,
  conversationId: true,
  sourceMessageId: true,
  versionNumber: true,
  subject: true,
  bodyText: true,
  draftHash: true,
  source: true,
  createdAt: true,
} satisfies Prisma.DraftVersionSelect;

const draftExecutionSelect = {
  id: true,
  model: true,
  status: true,
  outputRef: true,
  pipelineEvents: {
    where: { step: "reply.draft.saved" },
    orderBy: [{ occurredAt: "desc" as const }, { id: "desc" as const }],
    take: 1,
    select: { metadata: true },
  },
} satisfies Prisma.AiExecutionSelect;

interface ActorContext {
  tenantId: string;
  membershipId: string;
  userId: string;
}

interface LockedRow {
  id: string;
}

interface DraftEligibility {
  reason: string | null;
  conversation: Prisma.ConversationGetPayload<{
    select: typeof conversationSelect;
  }> | null;
  latestInbound: Prisma.EmailMessageGetPayload<{
    select: typeof messageSelect;
  }> | null;
  intelligence: ReplyDraftContext["intelligence"];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function resultFromMetadata(
  metadata: Prisma.JsonValue | null,
): ReplyDraftContext["intelligence"] {
  const result = asRecord(asRecord(metadata)?.result);
  if (
    !result ||
    typeof result.intent !== "string" ||
    typeof result.sentiment !== "string" ||
    typeof result.urgency !== "string" ||
    typeof result.leadIntent !== "string" ||
    typeof result.escalationRequired !== "boolean" ||
    typeof result.confidence !== "number" ||
    typeof result.explanation !== "string"
  ) {
    return null;
  }
  return {
    intent: result.intent,
    sentiment: result.sentiment,
    urgency: result.urgency,
    leadIntent: result.leadIntent,
    escalationRequired: result.escalationRequired,
    confidence: result.confidence,
    explanation: result.explanation.slice(0, 500),
  };
}

function mapMessage(
  message: Prisma.EmailMessageGetPayload<{ select: typeof messageSelect }>,
): NonNullable<ReplyDraftContext["latestInbound"]> {
  return {
    id: message.id,
    direction: message.direction,
    fromEmailNormalized: message.fromEmailNormalized,
    toEmailNormalized: message.toEmailNormalized,
    subject: message.subject,
    bodyText: message.bodyText,
    status: message.status,
    receivedAt: message.receivedAt,
    sentAt: message.sentAt,
    createdAt: message.createdAt,
  };
}

function mapDraft(
  draft: Prisma.DraftVersionGetPayload<{ select: typeof draftSelect }>,
  execution?: Prisma.AiExecutionGetPayload<{
    select: typeof draftExecutionSelect;
  }> | null,
): DraftRecord {
  return {
    ...draft,
    model: execution?.model ?? null,
    status: execution?.status ?? null,
    metadata: execution?.pipelineEvents[0]?.metadata ?? null,
  };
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

async function latestIntelligence(
  transaction: Prisma.TransactionClient,
  tenantId: string,
  conversationId: string,
  emailMessageId: string,
): Promise<ReplyDraftContext["intelligence"]> {
  const execution = await transaction.aiExecution.findFirst({
    where: {
      tenantId,
      conversationId,
      emailMessageId,
      pipelineEvents: {
        some: { step: "intelligence.classification" },
      },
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
  return resultFromMetadata(execution?.pipelineEvents[0]?.metadata ?? null);
}

async function checkEligibility(
  transaction: Prisma.TransactionClient,
  tenantId: string,
  conversationId: string,
  expectedSourceMessageId?: string,
): Promise<DraftEligibility> {
  const conversation = await transaction.conversation.findFirst({
    where: { id: conversationId, tenantId },
    select: conversationSelect,
  });
  if (!conversation) {
    return {
      reason: "Conversation not found.",
      conversation: null,
      latestInbound: null,
      intelligence: null,
    };
  }

  const [activeTakeover, latestInbound] = await Promise.all([
    transaction.humanTakeover.findFirst({
      where: { tenantId, conversationId, status: "active" },
      select: { id: true },
    }),
    transaction.emailMessage.findFirst({
      where: { tenantId, conversationId, direction: "inbound" },
      orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
      select: messageSelect,
    }),
  ]);
  if (conversation.status === "closed") {
    return { reason: "Drafting is unavailable for closed conversations.", conversation, latestInbound, intelligence: null };
  }
  if (conversation.status === "needs_review") {
    return { reason: "This conversation requires human review.", conversation, latestInbound, intelligence: null };
  }
  if (conversation.humanTakeover || activeTakeover) {
    return { reason: "Human takeover is active for this conversation.", conversation, latestInbound, intelligence: null };
  }
  if (!conversation.emailAccount || conversation.emailAccount.status !== "connected") {
    return { reason: "A connected email account is required to draft a reply.", conversation, latestInbound, intelligence: null };
  }
  if (!latestInbound) {
    return { reason: "No inbound message is available to answer.", conversation, latestInbound: null, intelligence: null };
  }
  if (expectedSourceMessageId && latestInbound.id !== expectedSourceMessageId) {
    return { reason: "A newer inbound message arrived; refresh and try again.", conversation, latestInbound, intelligence: null };
  }
  const intelligence = await latestIntelligence(
    transaction,
    tenantId,
    conversationId,
    latestInbound.id,
  );
  if (!intelligence) {
    return { reason: "Email intelligence analysis is required before drafting.", conversation, latestInbound, intelligence: null };
  }
  if (
    intelligence.escalationRequired ||
    intelligence.intent === "unknown" ||
    intelligence.intent === "angry_legal"
  ) {
    return { reason: "This message requires human review and cannot be drafted automatically.", conversation, latestInbound, intelligence };
  }
  return { reason: null, conversation, latestInbound, intelligence };
}

async function findDraft(
  transaction: Prisma.TransactionClient | PrismaClient,
  tenantId: string,
  draftId: string,
): Promise<DraftRecord | null> {
  const draft = await transaction.draftVersion.findFirst({
    where: { id: draftId, tenantId },
    select: draftSelect,
  });
  if (!draft) return null;
  const execution = await transaction.aiExecution.findFirst({
    where: {
      tenantId,
      outputRef: draft.id,
      pipelineEvents: { some: { step: "reply.draft.saved" } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: draftExecutionSelect,
  });
  return mapDraft(draft, execution);
}

async function loadDraftsWithExecutions(
  transaction: Prisma.TransactionClient | PrismaClient,
  drafts: Array<Prisma.DraftVersionGetPayload<{ select: typeof draftSelect }>>,
  tenantId: string,
): Promise<DraftRecord[]> {
  if (drafts.length === 0) return [];
  const executions = await transaction.aiExecution.findMany({
    where: {
      tenantId,
      outputRef: { in: drafts.map((draft) => draft.id) },
      pipelineEvents: { some: { step: "reply.draft.saved" } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: draftExecutionSelect,
  });
  const byDraftId = new Map(
    executions.map((execution) => [execution.outputRef ?? "", execution]),
  );
  return drafts.map((draft) => mapDraft(draft, byDraftId.get(draft.id)));
}

function savedEventMetadata(input: {
  generated: ReplyGenerationOutput;
  citations: ReplyCitation[];
  tone: ReplyTone;
  model: string;
  sourceMessageId: string;
  inputHash: string;
}): Prisma.InputJsonObject {
  return {
    provider: "gemini",
    model: input.model,
    tone: input.tone,
    sourceMessageId: input.sourceMessageId,
    inputHash: input.inputHash,
    explanation: input.generated.explanation,
    warnings: input.generated.warnings,
    requiresHumanInput: input.generated.requiresHumanInput,
    sourceReferences: input.citations.map((citation) => ({
      chunkId: citation.chunkId,
      entryId: citation.entryId,
      revisionId: citation.revisionId,
      version: citation.version,
      title: citation.title,
      sourceType: citation.sourceType,
      sourceUrl: citation.sourceUrl,
      sourceLocator: citation.sourceLocator,
      score: citation.score,
    })),
  };
}

export class PrismaReplyDraftRepository implements ReplyDraftRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async getContext(
    tenantId: string,
    conversationId: string,
  ): Promise<ReplyDraftContext | null> {
    return this.prisma.$transaction(async (transaction) => {
      const eligibility = await checkEligibility(
        transaction,
        tenantId,
        conversationId,
      );
      if (!eligibility.conversation) return null;
      const [activeTakeover, messages] = await Promise.all([
        transaction.humanTakeover.findFirst({
          where: { tenantId, conversationId, status: "active" },
          select: { id: true },
        }),
        transaction.emailMessage.findMany({
          where: {
            tenantId,
            conversationId,
            OR: [
              { direction: "inbound" },
              { direction: "outbound", status: "sent" },
            ],
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 12,
          select: messageSelect,
        }),
      ]);
      const conversation = eligibility.conversation;
      return {
        tenantId,
        conversationId,
        status: conversation.status,
        intent: conversation.intent,
        urgency: conversation.urgency,
        summary: conversation.summary,
        humanTakeover: conversation.humanTakeover,
        activeTakeover: activeTakeover !== null,
        lead: conversation.lead
          ? {
              name: conversation.lead.name,
              email: conversation.lead.emailNormalized,
              company: conversation.lead.company,
              role: conversation.lead.role,
            }
          : null,
        emailAccount: conversation.emailAccount
          ? {
              id: conversation.emailAccount.id,
              email: conversation.emailAccount.emailNormalized,
              status: conversation.emailAccount.status,
            }
          : null,
        latestInbound: eligibility.latestInbound
          ? mapMessage(eligibility.latestInbound)
          : null,
        history: messages.reverse().map(mapMessage),
        intelligence: eligibility.intelligence,
      };
    });
  }

  async beginDraft(input: {
    actor: Parameters<ReplyDraftRepository["beginDraft"]>[0]["actor"];
    conversationId: string;
    sourceMessageId: string;
    correlationId: string;
    inputHash: string;
    model: string;
    tone: ReplyTone;
    now: Date;
  }): Promise<DraftClaim> {
    return this.prisma.$transaction(async (transaction) => {
      await ensureActor(transaction, input.actor, "ai:replies:create");
      const lockedConversation = await transaction.$queryRaw<LockedRow[]>`
        SELECT "id"
        FROM "Conversation"
        WHERE "tenantId" = ${input.actor.tenantId}::uuid
          AND "id" = ${input.conversationId}::uuid
        FOR UPDATE
      `;
      if (lockedConversation.length !== 1) return { kind: "notFound" };
      const eligibility = await checkEligibility(
        transaction,
        input.actor.tenantId,
        input.conversationId,
        input.sourceMessageId,
      );
      if (eligibility.reason) {
        return { kind: "blocked", reason: eligibility.reason };
      }
      const emailAccount = eligibility.conversation?.emailAccount;
      if (!emailAccount) {
        return {
          kind: "blocked",
          reason: "A connected email account is required to draft a reply.",
        };
      }
      const connectedAccount = await transaction.$queryRaw<LockedRow[]>`
        SELECT "id"
        FROM "EmailAccount"
        WHERE "tenantId" = ${input.actor.tenantId}::uuid
          AND "id" = ${emailAccount.id}::uuid
          AND "status" = 'connected'
        FOR SHARE
      `;
      if (connectedAccount.length !== 1) {
        return {
          kind: "blocked",
          reason: "A connected email account is required to draft a reply.",
        };
      }

      const existing = await transaction.aiExecution.findUnique({
        where: {
          tenantId_correlationId: {
            tenantId: input.actor.tenantId,
            correlationId: input.correlationId,
          },
        },
        select: {
          id: true,
          status: true,
          startedAt: true,
          outputRef: true,
        },
      });
      if (existing?.status === "succeeded" && existing.outputRef) {
        const draft = await findDraft(
          transaction,
          input.actor.tenantId,
          existing.outputRef,
        );
        if (draft) return { kind: "existing", draft };
      }
      if (
        existing?.status === "running" &&
        input.now.getTime() - existing.startedAt.getTime() < 5 * 60 * 1000
      ) {
        return { kind: "running" };
      }

      const claimToken = randomUUID();
      const execution = existing
        ? await transaction.aiExecution.update({
            where: {
              tenantId_id: {
                tenantId: input.actor.tenantId,
                id: existing.id,
              },
            },
            data: {
              status: "running",
              model: input.model,
              startedAt: input.now,
              completedAt: null,
              outputRef: null,
              safeErrorCode: null,
              hash: input.inputHash,
              inputRef: `reply-draft-claim:${claimToken}`,
            },
            select: { id: true },
          })
        : await transaction.aiExecution.create({
            data: {
              tenantId: input.actor.tenantId,
              conversationId: input.conversationId,
              leadId: eligibility.conversation?.leadId ?? null,
              emailMessageId: input.sourceMessageId,
              correlationId: input.correlationId,
              model: input.model,
              status: "running",
              inputRef: `reply-draft-claim:${claimToken}`,
              hash: input.inputHash,
              startedAt: input.now,
            },
            select: { id: true },
          });
      await transaction.pipelineEvent.create({
        data: {
          tenantId: input.actor.tenantId,
          aiExecutionId: execution.id,
          conversationId: input.conversationId,
          step: "reply.draft.started",
          label: "AI reply draft generation started",
          status: "running",
          safeMessage: "Reply draft generation started.",
          metadata: {
            tone: input.tone,
            inputHash: input.inputHash,
            sourceMessageId: input.sourceMessageId,
          },
          occurredAt: input.now,
        },
      });
      return {
        kind: "claimed",
        executionId: execution.id,
        inputHash: input.inputHash,
        claimToken,
      };
    });
  }

  async saveDraft(input: {
    actor: Parameters<ReplyDraftRepository["saveDraft"]>[0]["actor"];
    executionId: string;
    claimToken: string;
    conversationId: string;
    sourceMessageId: string;
    inputHash: string;
    model: string;
    tone: ReplyTone;
    generated: ReplyGenerationOutput;
    citations: ReplyCitation[];
    now: Date;
  }): Promise<DraftRecord | { kind: "blocked"; reason: string }> {
    return this.prisma.$transaction(async (transaction) => {
      await ensureActor(transaction, input.actor, "ai:replies:create");
      const lockedConversation = await transaction.$queryRaw<LockedRow[]>`
        SELECT "id"
        FROM "Conversation"
        WHERE "tenantId" = ${input.actor.tenantId}::uuid
          AND "id" = ${input.conversationId}::uuid
        FOR UPDATE
      `;
      if (lockedConversation.length !== 1) {
        return { kind: "blocked", reason: "Conversation is no longer available." };
      }
      const eligibility = await checkEligibility(
        transaction,
        input.actor.tenantId,
        input.conversationId,
        input.sourceMessageId,
      );
      if (eligibility.reason || !eligibility.conversation || !eligibility.latestInbound) {
        return {
          kind: "blocked",
          reason: eligibility.reason ?? "Reply drafting is no longer available.",
        };
      }
      const emailAccount = eligibility.conversation.emailAccount;
      if (!emailAccount) {
        return {
          kind: "blocked",
          reason: "A connected email account is required to draft a reply.",
        };
      }
      const connectedAccount = await transaction.$queryRaw<LockedRow[]>`
        SELECT "id"
        FROM "EmailAccount"
        WHERE "tenantId" = ${input.actor.tenantId}::uuid
          AND "id" = ${emailAccount.id}::uuid
          AND "status" = 'connected'
        FOR SHARE
      `;
      if (connectedAccount.length !== 1) {
        return {
          kind: "blocked",
          reason: "A connected email account is required to draft a reply.",
        };
      }

      const execution = await transaction.aiExecution.findFirst({
        where: {
          id: input.executionId,
          tenantId: input.actor.tenantId,
          status: "running",
          inputRef: `reply-draft-claim:${input.claimToken}`,
          emailMessageId: input.sourceMessageId,
          conversationId: input.conversationId,
        },
        select: { id: true, leadId: true },
      });
      if (!execution) {
        return { kind: "blocked", reason: "Draft generation claim is no longer active." };
      }

      const draftHash = createHash("sha256")
        .update(JSON.stringify([input.generated.subject, input.generated.bodyText]))
        .digest("hex");
      const duplicate = await transaction.draftVersion.findFirst({
        where: {
          tenantId: input.actor.tenantId,
          conversationId: input.conversationId,
          sourceMessageId: input.sourceMessageId,
          draftHash,
        },
        select: draftSelect,
      });
      if (duplicate) {
        const existingDraft = await findDraft(
          transaction,
          input.actor.tenantId,
          duplicate.id,
        );
        if (!existingDraft) {
          throw new Error("Existing draft version could not be read.");
        }
        const metadata: Prisma.InputJsonObject = {
          ...savedEventMetadata({
            generated: input.generated,
            citations: input.citations,
            tone: input.tone,
            model: input.model,
            sourceMessageId: input.sourceMessageId,
            inputHash: input.inputHash,
          }),
          draftVersionId: duplicate.id,
          reusedExistingDraft: true,
        };
        await transaction.pipelineEvent.create({
          data: {
            tenantId: input.actor.tenantId,
            aiExecutionId: input.executionId,
            conversationId: input.conversationId,
            leadId: execution.leadId,
            step: "reply.draft.saved",
            label: "Existing identical AI reply draft reused",
            status: "success",
            safeMessage: "An identical reply draft already exists and was reused.",
            metadata,
            occurredAt: input.now,
          },
        });
        await transaction.aiExecution.update({
          where: {
            tenantId_id: {
              tenantId: input.actor.tenantId,
              id: input.executionId,
            },
          },
          data: {
            status: "succeeded",
            outputRef: duplicate.id,
            hash: input.inputHash,
            completedAt: input.now,
            safeErrorCode: null,
          },
        });
        await transaction.auditLog.create({
          data: {
            tenantId: input.actor.tenantId,
            actorType: "user",
            actorMembershipId: input.actor.membershipId,
            leadId: execution.leadId,
            conversationId: input.conversationId,
            draftVersionId: duplicate.id,
            event: "ai.reply.draft.reused",
            outcome: "Held_for_approval",
            source: "user",
            details: "An identical AI reply draft was reused.",
            afterMetadata: {
              draftVersionId: duplicate.id,
              sourceMessageId: input.sourceMessageId,
              draftHash,
            },
            timestamp: input.now,
          },
        });
        return {
          ...existingDraft,
          model: input.model,
          status: "succeeded",
          metadata,
        };
      }
      const previousVersion = await transaction.draftVersion.aggregate({
        where: {
          tenantId: input.actor.tenantId,
          conversationId: input.conversationId,
        },
        _max: { versionNumber: true },
      });
      const draft = await transaction.draftVersion.create({
        data: {
          tenantId: input.actor.tenantId,
          conversationId: input.conversationId,
          sourceMessageId: input.sourceMessageId,
          versionNumber: (previousVersion._max.versionNumber ?? 0) + 1,
          subject: input.generated.subject,
          bodyText: input.generated.bodyText,
          draftHash,
          source: "ai",
          createdByMembershipId: input.actor.membershipId,
        },
        select: draftSelect,
      });

      const emailMessage = await transaction.emailMessage.create({
        data: {
          tenantId: input.actor.tenantId,
          conversationId: input.conversationId,
          emailAccountId: emailAccount.id,
          direction: "outbound",
          fromEmailNormalized: emailAccount.emailNormalized,
          toEmailNormalized: eligibility.latestInbound.fromEmailNormalized,
          subject: input.generated.subject,
          bodyText: input.generated.bodyText,
          status: "draft",
          untrustedContent: true,
        },
        select: { id: true },
      });
      const outboundMessage = await transaction.outboundMessage.create({
        data: {
          tenantId: input.actor.tenantId,
          conversationId: input.conversationId,
          emailMessageId: emailMessage.id,
          draftVersionId: draft.id,
          emailAccountId: emailAccount.id,
          recipientEmailNormalized: eligibility.latestInbound.fromEmailNormalized,
          status: "draft",
          idempotencyKey: `ai-draft:${draft.id}`,
        },
        select: { id: true },
      });
      const metadata = savedEventMetadata({
        generated: input.generated,
        citations: input.citations,
        tone: input.tone,
        model: input.model,
        sourceMessageId: input.sourceMessageId,
        inputHash: input.inputHash,
      });
      await transaction.pipelineEvent.create({
        data: {
          tenantId: input.actor.tenantId,
          aiExecutionId: input.executionId,
          conversationId: input.conversationId,
          leadId: execution.leadId,
          step: "reply.draft.saved",
          label: "AI reply draft saved for human review",
          status: "success",
          safeMessage: "The reply draft was saved and has not been sent.",
          metadata: {
            ...metadata,
            draftVersionId: draft.id,
            outboundMessageId: outboundMessage.id,
            emailMessageId: emailMessage.id,
          },
          occurredAt: input.now,
        },
      });
      await transaction.aiExecution.update({
        where: {
          tenantId_id: {
            tenantId: input.actor.tenantId,
            id: input.executionId,
          },
        },
        data: {
          status: "succeeded",
          outputRef: draft.id,
          hash: input.inputHash,
          completedAt: input.now,
          safeErrorCode: null,
        },
      });
      await transaction.auditLog.create({
        data: {
          tenantId: input.actor.tenantId,
          actorType: "user",
          actorMembershipId: input.actor.membershipId,
          leadId: execution.leadId,
          conversationId: input.conversationId,
          outboundMessageId: outboundMessage.id,
          draftVersionId: draft.id,
          event: "ai.reply.draft.created",
          outcome: "Held_for_approval",
          source: "user",
          details: "An AI reply draft was saved for human review.",
          afterMetadata: {
            draftVersionId: draft.id,
            sourceMessageId: input.sourceMessageId,
            versionNumber: draft.versionNumber,
            draftHash,
            requiresHumanInput: input.generated.requiresHumanInput,
            sourceReferenceCount: input.citations.length,
          },
          timestamp: input.now,
        },
      });
      return {
        ...draft,
        model: input.model,
        status: "succeeded",
        metadata,
      };
    });
  }

  async failDraft(input: {
    actor: Parameters<ReplyDraftRepository["failDraft"]>[0]["actor"];
    executionId: string;
    claimToken: string;
    safeErrorCode: string;
    now: Date;
  }): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      await ensureActor(transaction, input.actor);
      const execution = await transaction.aiExecution.findFirst({
        where: {
          id: input.executionId,
          tenantId: input.actor.tenantId,
          status: "running",
          inputRef: `reply-draft-claim:${input.claimToken}`,
        },
        select: { id: true, conversationId: true, leadId: true },
      });
      if (!execution) return;
      await transaction.pipelineEvent.create({
        data: {
          tenantId: input.actor.tenantId,
          aiExecutionId: execution.id,
          conversationId: execution.conversationId,
          leadId: execution.leadId,
          step: "reply.draft.failed",
          label: "AI reply draft generation failed",
          status: "error",
          safeMessage: "Reply draft generation failed; no draft was saved.",
          metadata: { safeErrorCode: input.safeErrorCode },
          occurredAt: input.now,
        },
      });
      await transaction.aiExecution.update({
        where: {
          tenantId_id: { tenantId: input.actor.tenantId, id: execution.id },
        },
        data: {
          status: "failed",
          safeErrorCode: input.safeErrorCode,
          completedAt: input.now,
        },
      });
      await transaction.auditLog.create({
        data: {
          tenantId: input.actor.tenantId,
          actorType: "user",
          actorMembershipId: input.actor.membershipId,
          conversationId: execution.conversationId,
          leadId: execution.leadId,
          event: "ai.reply.draft.failed",
          outcome: "Failed",
          source: "user",
          details: "AI reply draft generation failed; no draft was saved.",
          afterMetadata: { safeErrorCode: input.safeErrorCode },
          timestamp: input.now,
        },
      });
    });
  }

  async getDraft(tenantId: string, draftId: string): Promise<DraftRecord | null> {
    return findDraft(this.prisma, tenantId, draftId);
  }

  async listConversationDrafts(
    tenantId: string,
    conversationId: string,
    page: number,
    limit: number,
  ): Promise<{ drafts: DraftRecord[]; total: number }> {
    const where = { tenantId, conversationId };
    const [drafts, total] = await this.prisma.$transaction([
      this.prisma.draftVersion.findMany({
        where,
        orderBy: [{ versionNumber: "desc" }, { id: "desc" }],
        skip: (page - 1) * limit,
        take: limit,
        select: draftSelect,
      }),
      this.prisma.draftVersion.count({ where }),
    ]);
    return {
      drafts: await loadDraftsWithExecutions(this.prisma, drafts, tenantId),
      total,
    };
  }

  async listDraftVersions(
    tenantId: string,
    draftId: string,
    page: number,
    limit: number,
  ): Promise<{ drafts: DraftRecord[]; total: number } | null> {
    const selected = await this.prisma.draftVersion.findFirst({
      where: { id: draftId, tenantId },
      select: { conversationId: true },
    });
    if (!selected) return null;
    const where = { tenantId, conversationId: selected.conversationId };
    const [drafts, total] = await this.prisma.$transaction([
      this.prisma.draftVersion.findMany({
        where,
        orderBy: [{ versionNumber: "desc" }, { id: "desc" }],
        skip: (page - 1) * limit,
        take: limit,
        select: draftSelect,
      }),
      this.prisma.draftVersion.count({ where }),
    ]);
    return {
      drafts: await loadDraftsWithExecutions(this.prisma, drafts, tenantId),
      total,
    };
  }
}
