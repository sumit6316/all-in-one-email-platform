import { Prisma, type PrismaClient } from "../generated/prisma/client.ts";
import { OWNER_PERMISSIONS } from "./owner-permissions.ts";
import type {
  AuthUserRecord,
  MembershipRecord,
  RefreshSessionRecord,
  SessionWithUser,
  TenantRecord,
} from "./auth.types.ts";
import type {
  AuthRepository,
  CreateSessionInput,
  RegisterAccountInput,
  RegistrationRecord,
  RotateSessionResult,
  SelectTenantResult,
} from "./auth.repository.ts";

type MembershipWithRelations = {
  id: string;
  status: MembershipRecord["status"];
  tenant: {
    id: string;
    name: string;
    slug: string;
    status: TenantRecord["status"];
  };
  role: {
    id: string;
    name: string;
    tenantId: string | null;
    systemRole: boolean;
    permissions: Prisma.JsonValue;
  };
};

function mapUser(user: {
  id: string;
  emailNormalized: string;
  name: string;
  status: AuthUserRecord["status"];
  passwordHash: string | null;
}): AuthUserRecord {
  return {
    id: user.id,
    emailNormalized: user.emailNormalized,
    name: user.name,
    status: user.status,
    passwordHash: user.passwordHash,
  };
}

function mapTenant(tenant: MembershipWithRelations["tenant"]): TenantRecord {
  return {
    id: tenant.id,
    name: tenant.name,
    slug: tenant.slug,
    status: tenant.status,
  };
}

function mapMembership(membership: MembershipWithRelations): MembershipRecord {
  return {
    id: membership.id,
    status: membership.status,
    tenant: mapTenant(membership.tenant),
    role: {
      id: membership.role.id,
      name: membership.role.name,
      tenantId: membership.role.tenantId,
      systemRole: membership.role.systemRole,
      permissions: membership.role.permissions,
    },
  };
}

function mapSession(session: {
  id: string;
  userId: string;
  tokenHash: string;
  csrfTokenHash: string;
  familyId: string;
  activeTenantId: string | null;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedBySessionId: string | null;
}): RefreshSessionRecord {
  return {
    id: session.id,
    userId: session.userId,
    tokenHash: session.tokenHash,
    csrfTokenHash: session.csrfTokenHash,
    familyId: session.familyId,
    activeTenantId: session.activeTenantId,
    createdAt: session.createdAt,
    expiresAt: session.expiresAt,
    revokedAt: session.revokedAt,
    replacedBySessionId: session.replacedBySessionId,
  };
}

function sessionData(session: CreateSessionInput) {
  return {
    id: session.id,
    userId: session.userId,
    tokenHash: session.tokenHash,
    csrfTokenHash: session.csrfTokenHash,
    familyId: session.familyId,
    activeTenantId: session.activeTenantId,
    expiresAt: session.expiresAt,
  };
}

function isTransactionConflict(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "P2034"
  );
}

export class PrismaAuthRepository implements AuthRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async register(input: RegisterAccountInput): Promise<RegistrationRecord> {
    return this.prisma.$transaction(async (transaction) => {
      const user = await transaction.user.create({
        data: {
          id: input.userId,
          name: input.name,
          emailNormalized: input.email,
          passwordHash: input.passwordHash,
          status: "active",
        },
      });

      const tenant = await transaction.tenant.create({
        data: {
          name: input.tenantName,
          slug: input.tenantSlug,
          status: "active",
        },
      });

      await transaction.systemControl.create({
        data: {
          tenantId: tenant.id,
          state: "running",
          sendingPaused: false,
        },
      });

      const role = await transaction.role.create({
        data: {
          tenantId: tenant.id,
          name: "owner",
          systemRole: false,
          permissions: [...OWNER_PERMISSIONS],
        },
      });

      const membership = await transaction.membership.create({
        data: {
          tenantId: tenant.id,
          userId: user.id,
          roleId: role.id,
          status: "active",
        },
        include: {
          tenant: true,
          role: true,
        },
      });

      const session = await transaction.refreshSession.create({
        data: sessionData({
          ...input.session,
          userId: user.id,
          activeTenantId: tenant.id,
        }),
      });

      return {
        user: mapUser(user),
        tenant: {
          id: tenant.id,
          name: tenant.name,
          slug: tenant.slug,
          status: tenant.status,
        },
        membership: mapMembership(membership),
        session: mapSession(session),
      };
    });
  }

  async findUserByEmail(email: string): Promise<AuthUserRecord | null> {
    const user = await this.prisma.user.findUnique({
      where: { emailNormalized: email },
    });
    return user ? mapUser(user) : null;
  }

  async findActiveUser(userId: string): Promise<AuthUserRecord | null> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, status: "active" },
    });
    return user ? mapUser(user) : null;
  }

  async validateActiveSession(
    sessionId: string,
    userId: string,
    now: Date,
  ): Promise<boolean> {
    const session = await this.prisma.refreshSession.findFirst({
      where: {
        id: sessionId,
        userId,
        revokedAt: null,
        expiresAt: { gt: now },
        user: { is: { status: "active" } },
      },
      select: { id: true },
    });
    return session !== null;
  }

  async findUserProfile(
    userId: string,
  ): Promise<{ user: AuthUserRecord; memberships: MembershipRecord[] } | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        memberships: {
          where: {
            status: "active",
            tenant: { is: { status: "active" } },
          },
          include: { tenant: true, role: true },
          orderBy: { createdAt: "asc" },
        },
      },
    });
    if (!user) return null;

    return {
      user: mapUser(user),
      memberships: user.memberships.map(mapMembership),
    };
  }

  async createSession(input: CreateSessionInput): Promise<RefreshSessionRecord> {
    const session = await this.prisma.refreshSession.create({
      data: sessionData(input),
    });
    return mapSession(session);
  }

  async findSessionByTokenHash(tokenHash: string): Promise<SessionWithUser | null> {
    const session = await this.prisma.refreshSession.findUnique({
      where: { tokenHash },
      include: {
        user: {
          select: { status: true },
        },
      },
    });
    if (!session) return null;

    return {
      session: mapSession(session),
      userStatus: session.user.status,
    };
  }

  async rotateSession(
    current: RefreshSessionRecord,
    next: CreateSessionInput,
    now: Date,
  ): Promise<RotateSessionResult> {
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const claimed = await transaction.refreshSession.updateMany({
          where: {
            id: current.id,
            userId: current.userId,
            tokenHash: current.tokenHash,
            revokedAt: null,
            expiresAt: { gt: now },
            user: { is: { status: "active" } },
          },
          data: { revokedAt: now },
        });

        if (claimed.count !== 1) {
          return { kind: "invalid" };
        }

        const previous = await transaction.refreshSession.findUniqueOrThrow({
          where: { id: current.id },
          select: { activeTenantId: true },
        });
        const successor = await transaction.refreshSession.create({
          data: sessionData({
            ...next,
            userId: current.userId,
            familyId: current.familyId,
            activeTenantId: previous.activeTenantId,
          }),
        });
        await transaction.refreshSession.update({
          where: { id: current.id },
          data: { replacedBySessionId: successor.id },
        });

        return {
          kind: "rotated",
          session: mapSession(successor),
        };
      });
    } catch (error) {
      if (isTransactionConflict(error)) {
        return { kind: "conflict" };
      }
      throw error;
    }
  }

  async selectTenantForSession(
    sessionId: string,
    userId: string,
    tenantId: string,
    now: Date,
  ): Promise<SelectTenantResult> {
    try {
      return await this.prisma.$transaction(
        async (transaction) => {
          const session = await transaction.refreshSession.findFirst({
            where: {
              id: sessionId,
              userId,
              revokedAt: null,
              expiresAt: { gt: now },
              user: { is: { status: "active" } },
            },
            select: { id: true },
          });
          if (!session) {
            return { kind: "unauthorized" };
          }

          const membership = await transaction.membership.findFirst({
            where: {
              userId,
              tenantId,
              status: "active",
              tenant: { is: { status: "active" } },
              role: { is: { tenantId, systemRole: false } },
            },
            include: { tenant: true, role: true },
          });
          if (!membership) {
            return { kind: "forbidden" };
          }

          const updated = await transaction.refreshSession.updateMany({
            where: {
              id: sessionId,
              userId,
              revokedAt: null,
              expiresAt: { gt: now },
              user: { is: { status: "active" } },
            },
            data: { activeTenantId: tenantId },
          });
          if (updated.count !== 1) {
            return { kind: "unauthorized" };
          }

          return {
            kind: "selected",
            membership: mapMembership(membership),
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (isTransactionConflict(error)) {
        return { kind: "conflict" };
      }
      throw error;
    }
  }

  async revokeSessionFamily(familyId: string, revokedAt: Date): Promise<void> {
    await this.prisma.refreshSession.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt },
    });
  }

  async revokeSessionByTokenHash(tokenHash: string, revokedAt: Date): Promise<void> {
    await this.prisma.refreshSession.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt },
    });
  }

  async listActiveMemberships(userId: string): Promise<MembershipRecord[]> {
    const memberships = await this.prisma.membership.findMany({
      where: {
        userId,
        status: "active",
        tenant: { is: { status: "active" } },
      },
      include: { tenant: true, role: true },
      orderBy: { createdAt: "asc" },
    });
    return memberships.map(mapMembership);
  }

  async findActiveMembership(userId: string, tenantId: string): Promise<MembershipRecord | null> {
    const membership = await this.prisma.membership.findFirst({
      where: {
        userId,
        tenantId,
        status: "active",
        tenant: { is: { status: "active" } },
      },
      include: { tenant: true, role: true },
    });
    return membership ? mapMembership(membership) : null;
  }

}
