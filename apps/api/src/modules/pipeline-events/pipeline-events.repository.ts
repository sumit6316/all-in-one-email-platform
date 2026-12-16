import type { PrismaClient } from "../../generated/prisma/client.ts";
import type {
  PipelineEventCursor,
  PipelineEventRecord,
  PipelineEventRepository,
} from "./pipeline-events.types.ts";

const eventSelect = {
  id: true,
  occurredAt: true,
  step: true,
  label: true,
  status: true,
  safeMessage: true,
  metadata: true,
} as const;

export class PrismaPipelineEventRepository implements PipelineEventRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async getCursor(tenantId: string, id: string): Promise<PipelineEventCursor | null> {
    return this.prisma.pipelineEvent.findFirst({
      where: { id, tenantId },
      select: { id: true, occurredAt: true },
    });
  }

  async listAfter(
    tenantId: string,
    cursor: PipelineEventCursor,
    limit: number,
  ): Promise<PipelineEventRecord[]> {
    return this.prisma.pipelineEvent.findMany({
      where: {
        tenantId,
        ...(cursor
          ? {
              OR: [
                { occurredAt: { gt: cursor.occurredAt } },
                { occurredAt: cursor.occurredAt, id: { gt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
      take: limit,
      select: eventSelect,
    });
  }

  async listRecent(tenantId: string, limit: number): Promise<PipelineEventRecord[]> {
    const records = await this.prisma.pipelineEvent.findMany({
      where: { tenantId },
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
      take: limit,
      select: eventSelect,
    });
    return records.reverse();
  }
}
