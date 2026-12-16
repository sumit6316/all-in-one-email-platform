import type { PrismaClient } from "../../generated/prisma/client.ts";
import type { DevInboundRepository, SimulatorEmailAccount } from "./dev-inbound.types.ts";

export class PrismaDevInboundRepository implements DevInboundRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async listConnectedAccounts(tenantId: string): Promise<SimulatorEmailAccount[]> {
    const accounts = await this.prisma.emailAccount.findMany({
      where: { tenantId, status: "connected" },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, emailNormalized: true },
    });
    return accounts.map((account) => ({
      id: account.id,
      email: account.emailNormalized,
    }));
  }
}
