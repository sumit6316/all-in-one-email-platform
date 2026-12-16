import { Prisma, type PrismaClient } from "../../generated/prisma/client.ts";
import type {
  AuditLogCursor,
  AuditLogQuery,
  AuditLogRecord,
  AuditLogRepository,
} from "./audit-log.types.ts";

function safeConfidence(value: Prisma.Decimal | null): number | null {
  return value === null ? null : value.toNumber();
}

export class PrismaAuditLogRepository implements AuditLogRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async list(
    tenantId: string,
    query: AuditLogQuery,
    range: { from: Date; to: Date },
    cursor: AuditLogCursor | null,
  ): Promise<{ logs: AuditLogRecord[]; hasMore: boolean }> {
    const where: Prisma.AuditLogWhereInput = {
      tenantId,
      timestamp: { gte: range.from, lt: range.to },
      ...(query.event ? { event: query.event } : {}),
      ...(query.outcome ? { outcome: query.outcome } : {}),
      ...(cursor
        ? {
            OR: [
              { timestamp: { lt: cursor.timestamp } },
              { timestamp: cursor.timestamp, id: { lt: cursor.id } },
            ],
          }
        : {}),
    };

    const rows = await this.prisma.auditLog.findMany({
      where,
      orderBy: [{ timestamp: "desc" }, { id: "desc" }],
      take: query.limit + 1,
      select: {
        id: true,
        timestamp: true,
        event: true,
        classification: true,
        confidence: true,
        ruleApplied: true,
        outcome: true,
        source: true,
      },
    });
    const hasMore = rows.length > query.limit;
    const logs = rows.slice(0, query.limit).map((row): AuditLogRecord => ({
      ...row,
      confidence: safeConfidence(row.confidence),
    }));
    return { logs, hasMore };
  }
}
