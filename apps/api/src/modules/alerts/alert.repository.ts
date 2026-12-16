import { Prisma, type PrismaClient } from "../../generated/prisma/client.ts";
import type {
  AlertActionRecord,
  AlertListQuery,
  AlertRecord,
  AlertRepository,
} from "./alert.types.ts";

const alertSelect = {
  id: true,
  conversationId: true,
  leadId: true,
  status: true,
  intent: true,
  confidence: true,
  urgency: true,
  reason: true,
  preview: true,
  draft: true,
  receivedAt: true,
  resolvedAt: true,
  conversation: {
    select: { subject: true, humanTakeover: true, suggestedReply: true },
  },
  lead: { select: { name: true, emailNormalized: true, company: true } },
} satisfies Prisma.AlertSelect;

function mapAlert(row: Prisma.AlertGetPayload<{ select: typeof alertSelect }>): AlertRecord {
  return {
    ...row,
    confidence: row.confidence?.toNumber() ?? null,
  };
}

export class PrismaAlertRepository implements AlertRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async list(tenantId: string, query: AlertListQuery) {
    const where: Prisma.AlertWhereInput = {
      tenantId,
      ...(query.status ? { status: query.status } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.alert.findMany({
        where,
        orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: alertSelect,
      }),
      this.prisma.alert.count({ where }),
    ]);
    return { alerts: rows.map(mapAlert), total };
  }

  async getActionRecord(tenantId: string, alertId: string): Promise<AlertActionRecord | null> {
    return this.prisma.alert.findFirst({
      where: { id: alertId, tenantId },
      select: { id: true, conversationId: true, status: true },
    });
  }

  async getById(tenantId: string, alertId: string): Promise<AlertRecord | null> {
    const row = await this.prisma.alert.findFirst({
      where: { id: alertId, tenantId },
      select: alertSelect,
    });
    return row ? mapAlert(row) : null;
  }

  async dismiss(
    tenantId: string,
    alertId: string,
    membershipId: string,
    now: Date,
  ): Promise<"notFound" | "conflict" | "updated"> {
    return this.prisma.$transaction(async (transaction) => {
      const initial = await transaction.alert.findFirst({
        where: { id: alertId, tenantId },
        select: { conversationId: true },
      });
      if (!initial) return "notFound";

      const lockedConversation = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Conversation"
        WHERE "tenantId" = ${tenantId}::uuid AND "id" = ${initial.conversationId}::uuid
        FOR UPDATE
      `;
      if (lockedConversation.length !== 1) return "notFound";
      const lockedAlert = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Alert"
        WHERE "tenantId" = ${tenantId}::uuid AND "id" = ${alertId}::uuid
        FOR UPDATE
      `;
      if (lockedAlert.length !== 1) return "notFound";

      const current = await transaction.alert.findFirst({
        where: { id: alertId, tenantId },
        select: { conversationId: true, status: true },
      });
      if (!current) return "notFound";
      if (current.status !== "pending") return "conflict";

      const pendingApprovals = await transaction.approvalRequest.count({
        where: { tenantId, conversationId: current.conversationId, status: "pending" },
      });
      if (pendingApprovals > 0) return "conflict";

      const updated = await transaction.alert.updateMany({
        where: { id: alertId, tenantId, status: "pending" },
        data: {
          status: "dismissed",
          resolvedAt: now,
          resolvedByMembershipId: membershipId,
        },
      });
      if (updated.count !== 1) return "conflict";

      const remainingPending = await transaction.alert.count({
        where: {
          tenantId,
          conversationId: current.conversationId,
          status: "pending",
        },
      });
      if (remainingPending === 0) {
        await transaction.conversation.updateMany({
          where: {
            id: current.conversationId,
            tenantId,
            reviewStatus: "needs_review",
          },
          data: { reviewStatus: "dismissed" },
        });
      }

      await transaction.auditLog.create({
        data: {
          tenantId,
          actorType: "user",
          actorMembershipId: membershipId,
          conversationId: current.conversationId,
          event: "alert.dismissed",
          outcome: "Dismissed",
          source: "user",
          beforeMetadata: { alertStatus: "pending" },
          afterMetadata: { alertStatus: "dismissed" },
          timestamp: now,
        },
      });
      return "updated";
    });
  }
}
