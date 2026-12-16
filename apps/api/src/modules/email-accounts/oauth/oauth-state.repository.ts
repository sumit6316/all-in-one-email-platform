import type { PrismaClient } from "../../../generated/prisma/client.ts";
import type {
  ConsumedOAuthState,
  CreateOAuthStateInput,
  OAuthStateStore,
} from "./oauth-state.types.ts";

export class PrismaOAuthStateRepository implements OAuthStateStore {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async create(input: CreateOAuthStateInput): Promise<void> {
    await this.prisma.oAuthState.create({ data: input });
  }

  async consume(stateHash: string, now: Date): Promise<ConsumedOAuthState | null> {
    return this.prisma.$transaction(async (transaction) => {
      const state = await transaction.oAuthState.findFirst({
        where: {
          stateHash,
          consumedAt: null,
          expiresAt: { gt: now },
          session: {
            is: {
              revokedAt: null,
              expiresAt: { gt: now },
              user: { is: { status: "active" } },
            },
          },
        },
        include: {
          session: { select: { userId: true } },
        },
      });
      if (!state) return null;

      const claimed = await transaction.oAuthState.updateMany({
        where: {
          id: state.id,
          consumedAt: null,
          expiresAt: { gt: now },
        },
        data: { consumedAt: now },
      });
      if (claimed.count !== 1) return null;

      return {
        id: state.id,
        tenantId: state.tenantId,
        sessionId: state.sessionId,
        userId: state.session.userId,
        nonceHash: state.nonceHash,
        codeVerifierCiphertext: state.codeVerifierCiphertext,
        encryptionKeyVersion: state.encryptionKeyVersion,
        expiresAt: state.expiresAt,
      };
    });
  }
}
