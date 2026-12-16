import type { PrismaClient } from "../../generated/prisma/client.ts";
import type { AnalyticsMetrics, AnalyticsRepository } from "./analytics.types.ts";

export class PrismaAnalyticsRepository implements AnalyticsRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async getMetrics(
    tenantId: string,
    range: { from: Date; to: Date },
  ): Promise<AnalyticsMetrics> {
    const [totalLeads, outboundMessagesSubmitted, inboundReplies, interestedLeads, pendingApprovals, blockedActions] =
      await Promise.all([
        this.prisma.lead.count({
          where: { tenantId, deletedAt: null, createdAt: { gte: range.from, lt: range.to } },
        }),
        this.prisma.outboundMessage.count({
          where: {
            tenantId,
            status: "provider_submitted",
            submittedAt: { gte: range.from, lt: range.to },
          },
        }),
        this.prisma.emailMessage.count({
          where: {
            tenantId,
            direction: "inbound",
            receivedAt: { gte: range.from, lt: range.to },
          },
        }),
        this.prisma.lead.count({
          where: {
            tenantId,
            deletedAt: null,
            status: "interested",
            updatedAt: { gte: range.from, lt: range.to },
          },
        }),
        this.prisma.approvalRequest.count({
          where: { tenantId, status: "pending", createdAt: { gte: range.from, lt: range.to } },
        }),
        this.prisma.auditLog.count({
          where: { tenantId, outcome: "Blocked", timestamp: { gte: range.from, lt: range.to } },
        }),
      ]);
    return {
      totalLeads,
      outboundMessagesSubmitted,
      inboundReplies,
      interestedLeads,
      pendingApprovals,
      blockedActions,
    };
  }
}
