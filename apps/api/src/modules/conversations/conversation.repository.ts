import { Prisma, type PrismaClient } from "../../generated/prisma/client.ts";
import { cancelPendingFollowUps } from "../follow-ups/follow-up-cancellation.repository.ts";
import type {
  ConversationContext,
  ConversationDetailsRecord,
  ConversationListQuery,
  ConversationMessageRecord,
  ConversationRepository,
  ConversationStatus,
  ConversationWriteResult,
} from "./conversation.types.ts";

const inboxSelect = {
  id: true,
  leadId: true,
  subject: true,
  status: true,
  reviewStatus: true,
  intent: true,
  intentConfidence: true,
  urgency: true,
  reason: true,
  summary: true,
  suggestedReply: true,
  humanTakeover: true,
  lastInboundAt: true,
  createdAt: true,
  updatedAt: true,
  assignedMembershipId: true,
  lead: {
    select: {
      id: true,
      name: true,
      emailNormalized: true,
      company: true,
    },
  },
  emailAccount: {
    select: {
      id: true,
      emailNormalized: true,
      displayName: true,
      provider: true,
      status: true,
    },
  },
  assignedMembership: {
    select: {
      id: true,
      user: { select: { name: true, emailNormalized: true } },
    },
  },
  emailMessages: {
    take: 1,
    orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }],
    select: {
      id: true,
      conversationId: true,
      direction: true,
      fromEmailNormalized: true,
      toEmailNormalized: true,
      subject: true,
      bodyText: true,
      status: true,
      sentAt: true,
      receivedAt: true,
      createdAt: true,
    },
  },
} satisfies Prisma.ConversationSelect;

const detailsSelect = {
  ...inboxSelect,
  humanTakeovers: {
    where: { status: "active" as const },
    orderBy: [{ startedAt: "desc" as const }, { id: "desc" as const }],
    take: 1,
    select: {
      id: true,
      ownerMembershipId: true,
      startedAt: true,
      reason: true,
      ownerMembership: {
        select: {
          id: true,
          user: { select: { name: true, emailNormalized: true } },
        },
      },
    },
  },
  alerts: {
    orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }],
    select: {
      id: true,
      status: true,
      intent: true,
      urgency: true,
      confidence: true,
      receivedAt: true,
      createdAt: true,
      resolvedAt: true,
      resolvedByMembership: {
        select: {
          id: true,
          user: { select: { name: true, emailNormalized: true } },
        },
      },
    },
  },
} satisfies Prisma.ConversationSelect;

interface LockedRow {
  id: string;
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

async function lockActiveMembership(
  transaction: Prisma.TransactionClient,
  tenantId: string,
  membershipId: string,
): Promise<boolean> {
  const rows = await transaction.$queryRaw<LockedRow[]>`
    SELECT m."id"
    FROM "Membership" AS m
    INNER JOIN "Tenant" AS t ON t."id" = m."tenantId"
    INNER JOIN "User" AS u ON u."id" = m."userId"
    WHERE m."id" = ${membershipId}::uuid
      AND m."tenantId" = ${tenantId}::uuid
      AND m."status" = 'active'
      AND t."status" = 'active'
      AND u."status" = 'active'
    FOR SHARE OF m, t, u
  `;
  return rows.length === 1;
}

function auditData(input: {
  tenantId: string;
  membershipId: string;
  conversationId: string;
  event: string;
  beforeMetadata: Prisma.InputJsonObject;
  afterMetadata: Prisma.InputJsonObject;
  now: Date;
}) {
  return {
    tenantId: input.tenantId,
    actorType: "user" as const,
    actorMembershipId: input.membershipId,
    conversationId: input.conversationId,
    event: input.event,
    outcome: "Updated" as const,
    source: "user" as const,
    beforeMetadata: input.beforeMetadata,
    afterMetadata: input.afterMetadata,
    timestamp: input.now,
  };
}

export class PrismaConversationRepository implements ConversationRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  getRecentInbound(tenantId: string): Promise<ConversationMessageRecord[]> {
    return this.prisma.emailMessage.findMany({
      where: { tenantId, direction: "inbound", status: "received" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 25,
      select: {
        id: true,
        conversationId: true,
        direction: true,
        fromEmailNormalized: true,
        toEmailNormalized: true,
        subject: true,
        bodyText: true,
        status: true,
        sentAt: true,
        receivedAt: true,
        createdAt: true,
      },
    });
  }

  async list(tenantId: string, query: ConversationListQuery) {
    const where: Prisma.ConversationWhereInput = {
      tenantId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.intent ? { intent: query.intent } : {}),
      ...(query.urgency ? { urgency: query.urgency } : {}),
      ...(query.leadId ? { leadId: query.leadId } : {}),
      ...(query.assignedMembershipId
        ? { assignedMembershipId: query.assignedMembershipId }
        : {}),
      ...(query.humanTakeover !== undefined
        ? { humanTakeover: query.humanTakeover }
        : {}),
      ...(query.from || query.to
        ? {
            updatedAt: {
              ...(query.from ? { gte: query.from } : {}),
              ...(query.to ? { lte: query.to } : {}),
            },
          }
        : {}),
      ...(query.search
        ? {
            OR: [
              { subject: { contains: query.search, mode: "insensitive" } },
              {
                lead: {
                  is: {
                    name: { contains: query.search, mode: "insensitive" },
                  },
                },
              },
              {
                lead: {
                  is: {
                    emailNormalized: {
                      contains: query.search.toLowerCase(),
                      mode: "insensitive",
                    },
                  },
                },
              },
              {
                emailMessages: {
                  some: {
                    bodyText: { contains: query.search, mode: "insensitive" },
                  },
                },
              },
            ],
          }
        : {}),
    };
    const orderBy: Prisma.ConversationOrderByWithRelationInput = {
      [query.sortBy]: query.sortOrder,
    };
    const [conversations, total] = await this.prisma.$transaction([
      this.prisma.conversation.findMany({
        where,
        select: inboxSelect,
        orderBy: [orderBy, { id: "asc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.conversation.count({ where }),
    ]);
    return { conversations, total };
  }

  getById(
    tenantId: string,
    conversationId: string,
  ): Promise<ConversationDetailsRecord | null> {
    return this.prisma.conversation.findFirst({
      where: { id: conversationId, tenantId },
      select: detailsSelect,
    });
  }

  async getMessages(
    tenantId: string,
    conversationId: string,
    page: number,
    limit: number,
  ): Promise<{ messages: ConversationMessageRecord[]; total: number } | null> {
    return this.prisma.$transaction(async (transaction) => {
      const conversation = await transaction.conversation.findFirst({
        where: { id: conversationId, tenantId },
        select: { id: true },
      });
      if (!conversation) return null;

      const [messages, total] = await Promise.all([
        transaction.$queryRaw<ConversationMessageRecord[]>`
          SELECT
            "id",
            "conversationId",
            "direction"::text AS "direction",
            "fromEmailNormalized",
            "toEmailNormalized",
            "subject",
            "bodyText",
            "status"::text AS "status",
            "sentAt",
            "receivedAt",
            "createdAt"
          FROM "EmailMessage"
          WHERE "tenantId" = ${tenantId}::uuid
            AND "conversationId" = ${conversationId}::uuid
          ORDER BY COALESCE("receivedAt", "sentAt", "createdAt") ASC, "id" ASC
          OFFSET ${(page - 1) * limit}
          LIMIT ${limit}
        `,
        transaction.emailMessage.count({
          where: { tenantId, conversationId },
        }),
      ]);
      return { messages, total };
    });
  }

  async getAlerts(
    tenantId: string,
    conversationId: string,
  ): Promise<ConversationDetailsRecord["alerts"] | null> {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, tenantId },
      select: {
        alerts: {
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: {
            id: true,
            status: true,
            intent: true,
            urgency: true,
            confidence: true,
            receivedAt: true,
            createdAt: true,
            resolvedAt: true,
            resolvedByMembership: {
              select: {
                id: true,
                user: { select: { name: true, emailNormalized: true } },
              },
            },
          },
        },
      },
    });
    return conversation?.alerts ?? null;
  }

  async updateStatus(
    context: ConversationContext,
    conversationId: string,
    status: ConversationStatus,
    allowedFrom: ConversationStatus[],
    now: Date,
  ): Promise<ConversationWriteResult<{ status: ConversationStatus }>> {
    return this.prisma.$transaction(async (transaction) => {
      if (!(await lockConversation(transaction, context.tenantId, conversationId))) {
        return { kind: "notFound" };
      }
      if (
        !(await lockActiveMembership(
          transaction,
          context.tenantId,
          context.membershipId,
        ))
      ) {
        return { kind: "invalidActor" };
      }
      const current = await transaction.conversation.findFirst({
        where: { id: conversationId, tenantId: context.tenantId },
        select: { status: true },
      });
      if (!current) return { kind: "notFound" };
      if (current.status === status) {
        return { kind: "unchanged", value: { status } };
      }
      if (!allowedFrom.includes(current.status)) {
        return { kind: "invalidTransition" };
      }

      const updated = await transaction.conversation.updateMany({
        where: { id: conversationId, tenantId: context.tenantId },
        data: {
          status,
          closedAt: status === "closed" ? now : null,
        },
      });
      if (updated.count !== 1) return { kind: "notFound" };
      if (status === "closed") {
        await cancelPendingFollowUps(
          transaction,
          context.tenantId,
          now,
          "conversation_closed",
          { conversationId },
        );
      }
      await transaction.auditLog.create({
        data: auditData({
          tenantId: context.tenantId,
          membershipId: context.membershipId,
          conversationId,
          event: "conversation.status.changed",
          beforeMetadata: { status: current.status },
          afterMetadata: { status },
          now,
        }),
      });
      return { kind: "updated", value: { status } };
    });
  }

  async updateAssignment(
    context: ConversationContext,
    conversationId: string,
    assignedMembershipId: string | null,
    now: Date,
  ): Promise<
    ConversationWriteResult<{ assignedMembershipId: string | null }>
  > {
    return this.prisma.$transaction(async (transaction) => {
      if (!(await lockConversation(transaction, context.tenantId, conversationId))) {
        return { kind: "notFound" };
      }
      if (
        !(await lockActiveMembership(
          transaction,
          context.tenantId,
          context.membershipId,
        ))
      ) {
        return { kind: "invalidActor" };
      }
      if (
        assignedMembershipId &&
        !(await lockActiveMembership(
          transaction,
          context.tenantId,
          assignedMembershipId,
        ))
      ) {
        return { kind: "invalidTarget" };
      }
      const current = await transaction.conversation.findFirst({
        where: { id: conversationId, tenantId: context.tenantId },
        select: { assignedMembershipId: true },
      });
      if (!current) return { kind: "notFound" };
      if (current.assignedMembershipId === assignedMembershipId) {
        return { kind: "unchanged", value: { assignedMembershipId } };
      }

      const updated = await transaction.conversation.updateMany({
        where: { id: conversationId, tenantId: context.tenantId },
        data: { assignedMembershipId },
      });
      if (updated.count !== 1) return { kind: "notFound" };
      await transaction.auditLog.create({
        data: auditData({
          tenantId: context.tenantId,
          membershipId: context.membershipId,
          conversationId,
          event: assignedMembershipId
            ? "conversation.assigned"
            : "conversation.unassigned",
          beforeMetadata: {
            assignedMembershipId: current.assignedMembershipId,
          },
          afterMetadata: { assignedMembershipId },
          now,
        }),
      });
      return { kind: "updated", value: { assignedMembershipId } };
    });
  }

  async startTakeover(
    context: ConversationContext,
    conversationId: string,
    now: Date,
  ): Promise<ConversationWriteResult<{ takeoverId: string }>> {
    return this.prisma.$transaction(async (transaction) => {
      if (!(await lockConversation(transaction, context.tenantId, conversationId))) {
        return { kind: "notFound" };
      }
      if (
        !(await lockActiveMembership(
          transaction,
          context.tenantId,
          context.membershipId,
        ))
      ) {
        return { kind: "invalidActor" };
      }
      const conversation = await transaction.conversation.findFirst({
        where: { id: conversationId, tenantId: context.tenantId },
        select: { humanTakeover: true, reviewStatus: true, status: true },
      });
      if (!conversation) return { kind: "notFound" };
      const activeTakeover = await transaction.humanTakeover.findFirst({
        where: {
          tenantId: context.tenantId,
          conversationId,
          status: "active",
        },
        select: { id: true },
      });
      if (conversation.humanTakeover || activeTakeover) {
        return { kind: "alreadyActive" };
      }

      const takeover = await transaction.humanTakeover.create({
        data: {
          tenantId: context.tenantId,
          conversationId,
          ownerMembershipId: context.membershipId,
          status: "active",
          startedAt: now,
        },
        select: { id: true },
      });
      await transaction.conversation.updateMany({
        where: { id: conversationId, tenantId: context.tenantId },
        data: {
          humanTakeover: true,
          status: "needs_review",
          reviewStatus: "taken_over",
          closedAt: null,
        },
      });
      await cancelPendingFollowUps(
        transaction,
        context.tenantId,
        now,
        "human_takeover",
        { conversationId },
      );
      await transaction.alert.updateMany({
        where: {
          tenantId: context.tenantId,
          conversationId,
          status: "pending",
        },
        data: {
          status: "taken_over",
          resolvedAt: now,
          resolvedByMembershipId: context.membershipId,
        },
      });
      await transaction.auditLog.create({
        data: auditData({
          tenantId: context.tenantId,
          membershipId: context.membershipId,
          conversationId,
          event: "conversation.human_takeover.started",
          beforeMetadata: {
            humanTakeover: false,
            status: conversation.status,
            reviewStatus: conversation.reviewStatus,
          },
          afterMetadata: {
            humanTakeover: true,
            status: "needs_review",
            reviewStatus: "taken_over",
            takeoverId: takeover.id,
            ownerMembershipId: context.membershipId,
          },
          now,
        }),
      });
      return { kind: "updated", value: { takeoverId: takeover.id } };
    });
  }

  async endTakeover(
    context: ConversationContext,
    conversationId: string,
    now: Date,
  ): Promise<ConversationWriteResult<{ takeoverId: string }>> {
    return this.prisma.$transaction(async (transaction) => {
      if (!(await lockConversation(transaction, context.tenantId, conversationId))) {
        return { kind: "notFound" };
      }
      if (
        !(await lockActiveMembership(
          transaction,
          context.tenantId,
          context.membershipId,
        ))
      ) {
        return { kind: "invalidActor" };
      }
      const conversation = await transaction.conversation.findFirst({
        where: { id: conversationId, tenantId: context.tenantId },
        select: { humanTakeover: true, reviewStatus: true, status: true },
      });
      if (!conversation) return { kind: "notFound" };
      const activeTakeover = await transaction.humanTakeover.findFirst({
        where: {
          tenantId: context.tenantId,
          conversationId,
          status: "active",
        },
        select: { id: true, ownerMembershipId: true },
      });
      if (!activeTakeover || !conversation.humanTakeover) {
        return { kind: "notActive" };
      }

      const ended = await transaction.humanTakeover.updateMany({
        where: {
          id: activeTakeover.id,
          tenantId: context.tenantId,
          conversationId,
          status: "active",
        },
        data: { status: "ended", endedAt: now },
      });
      if (ended.count !== 1) return { kind: "notActive" };
      await transaction.conversation.updateMany({
        where: { id: conversationId, tenantId: context.tenantId },
        data: { humanTakeover: false, reviewStatus: "needs_review" },
      });
      await transaction.auditLog.create({
        data: auditData({
          tenantId: context.tenantId,
          membershipId: context.membershipId,
          conversationId,
          event: "conversation.human_takeover.ended",
          beforeMetadata: {
            humanTakeover: true,
            takeoverId: activeTakeover.id,
            ownerMembershipId: activeTakeover.ownerMembershipId,
          },
          afterMetadata: {
            humanTakeover: false,
            status: conversation.status,
            reviewStatus: "needs_review",
            endedAt: now.toISOString(),
            resolvedByMembershipId: context.membershipId,
          },
          now,
        }),
      });
      return { kind: "updated", value: { takeoverId: activeTakeover.id } };
    });
  }
}
