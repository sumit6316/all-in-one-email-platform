import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import { env } from "../config/env.ts";
import { HttpError } from "../errors/http-error.ts";
import type {
  AuthUserRecord,
  MembershipRecord,
  PublicMembership,
  PublicTenant,
  PublicUser,
  RefreshSessionRecord,
} from "./auth.types.ts";
import type { AuthRepository, CreateSessionInput } from "./auth.repository.ts";
import {
  createAccessToken,
  createTokenPair,
  hashToken,
  safeStringEqual,
} from "./token-service.ts";

const dummyPasswordHashPromise = bcrypt.hash(
  "unavailable-account-password",
  env.BCRYPT_ROUNDS,
);

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
  tenantName: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface AuthSessionResult {
  accessToken: string;
  refreshToken: string;
  csrfToken: string;
  refreshExpiresAt: Date;
  user: PublicUser;
  memberships: PublicMembership[];
  activeTenant: PublicTenant | null;
  sessionId: string;
}

function publicUser(user: AuthUserRecord): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.emailNormalized,
  };
}

function publicTenant(tenant: MembershipRecord["tenant"]): PublicTenant {
  return {
    id: tenant.id,
    name: tenant.name,
    slug: tenant.slug,
  };
}

function publicMembership(membership: MembershipRecord): PublicMembership {
  return {
    id: membership.id,
    tenant: publicTenant(membership.tenant),
    role: {
      name: membership.role.name,
      systemRole: membership.role.systemRole,
    },
  };
}

function createTenantSlug(name: string): string {
  const base =
    name
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60) || "tenant";
  return `${base}-${randomUUID().slice(0, 8)}`;
}

function newSessionInput(
  userId: string,
  activeTenantId: string | null,
  now: Date,
): CreateSessionInput & { refreshToken: string; csrfToken: string } {
  const tokens = createTokenPair(now);
  return {
    id: randomUUID(),
    userId,
    tokenHash: hashToken(tokens.refreshToken),
    csrfTokenHash: hashToken(tokens.csrfToken),
    familyId: randomUUID(),
    activeTenantId,
    expiresAt: tokens.refreshExpiresAt,
    refreshToken: tokens.refreshToken,
    csrfToken: tokens.csrfToken,
  };
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "P2002"
  );
}

export class AuthService {
  private readonly repository: AuthRepository;

  constructor(repository: AuthRepository) {
    this.repository = repository;
  }

  async register(input: RegisterInput): Promise<AuthSessionResult> {
    const now = new Date();
    const userId = randomUUID();
    const session = newSessionInput(userId, null, now);
    const passwordHash = await bcrypt.hash(input.password, env.BCRYPT_ROUNDS);

    try {
      const created = await this.repository.register({
        userId,
        name: input.name,
        email: input.email,
        passwordHash,
        tenantName: input.tenantName,
        tenantSlug: createTenantSlug(input.tenantName),
        session,
      });

      const memberships = [created.membership];
      return this.toAuthSession(
        created.user,
        created.session,
        memberships,
        session.refreshToken,
        session.csrfToken,
      );
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new HttpError(409, "Unable to register with the provided information");
      }
      throw error;
    }
  }

  async login(input: LoginInput): Promise<AuthSessionResult> {
    const user = await this.repository.findUserByEmail(input.email);
    const passwordHash = user?.passwordHash ?? (await dummyPasswordHashPromise);
    const passwordMatches = await bcrypt.compare(input.password, passwordHash);

    if (!user || user.status !== "active" || !passwordMatches) {
      throw new HttpError(401, "Invalid email or password");
    }

    const memberships = await this.repository.listActiveMemberships(user.id);
    const activeTenantId = memberships.length === 1 ? memberships[0]?.tenant.id ?? null : null;
    const now = new Date();
    const tokens = newSessionInput(user.id, activeTenantId, now);
    const session = await this.repository.createSession(tokens);

    return this.toAuthSession(user, session, memberships, tokens.refreshToken, tokens.csrfToken);
  }

  async refresh(refreshToken: string, csrfToken: string): Promise<AuthSessionResult> {
    const currentResult = await this.repository.findSessionByTokenHash(hashToken(refreshToken));
    if (!currentResult || currentResult.userStatus !== "active") {
      throw new HttpError(401, "Invalid or expired refresh token");
    }

    const { session: current } = currentResult;
    if (!safeStringEqual(hashToken(csrfToken), current.csrfTokenHash)) {
      throw new HttpError(403, "Invalid CSRF token");
    }

    const now = new Date();
    if (current.revokedAt) {
      await this.repository.revokeSessionFamily(current.familyId, now);
      throw new HttpError(401, "Invalid or expired refresh token");
    }
    if (current.expiresAt <= now) {
      throw new HttpError(401, "Invalid or expired refresh token");
    }

    const next = {
      ...newSessionInput(current.userId, current.activeTenantId, now),
      familyId: current.familyId,
    };
    const rotated = await this.repository.rotateSession(current, next, now);
    if (rotated.kind === "conflict") {
      throw new HttpError(503, "Authentication temporarily unavailable");
    }
    if (rotated.kind !== "rotated") {
      throw new HttpError(401, "Invalid or expired refresh token");
    }

    const user = await this.repository.findActiveUser(current.userId);
    if (!user) {
      await this.repository.revokeSessionFamily(current.familyId, now);
      throw new HttpError(401, "Invalid or expired refresh token");
    }

    const memberships = await this.repository.listActiveMemberships(current.userId);
    return this.toAuthSession(
      user,
      rotated.session,
      memberships,
      next.refreshToken,
      next.csrfToken,
    );
  }

  async logout(refreshToken: string, csrfToken: string): Promise<void> {
    const tokenHash = hashToken(refreshToken);
    const result = await this.repository.findSessionByTokenHash(tokenHash);
    if (!result) return;

    if (!safeStringEqual(hashToken(csrfToken), result.session.csrfTokenHash)) {
      throw new HttpError(403, "Invalid CSRF token");
    }

    await this.repository.revokeSessionByTokenHash(tokenHash, new Date());
  }

  async authenticateSession(userId: string, sessionId: string): Promise<void> {
    const active = await this.repository.validateActiveSession(
      sessionId,
      userId,
      new Date(),
    );
    if (!active) {
      throw new HttpError(401, "Authentication required");
    }
  }

  async currentUser(userId: string, activeTenantId: string | null) {
    const profile = await this.repository.findUserProfile(userId);
    if (!profile || profile.user.status !== "active") {
      throw new HttpError(401, "Authentication required");
    }

    const memberships = profile.memberships.map(publicMembership);
    const activeTenant =
      activeTenantId === null
        ? null
        : profile.memberships.find((membership) => membership.tenant.id === activeTenantId);

    return {
      user: publicUser(profile.user),
      memberships,
      activeTenant: activeTenant ? publicTenant(activeTenant.tenant) : null,
    };
  }

  async tenants(userId: string): Promise<PublicMembership[]> {
    const memberships = await this.repository.listActiveMemberships(userId);
    return memberships.map(publicMembership);
  }

  async selectTenant(
    userId: string,
    sessionId: string,
    tenantId: string,
  ): Promise<{ accessToken: string; tenant: PublicTenant }> {
    const selection = await this.repository.selectTenantForSession(
      sessionId,
      userId,
      tenantId,
      new Date(),
    );
    if (selection.kind === "unauthorized") {
      throw new HttpError(401, "Authentication required");
    }
    if (selection.kind === "conflict") {
      throw new HttpError(503, "Authentication temporarily unavailable");
    }
    if (selection.kind === "forbidden") {
      throw new HttpError(403, "Tenant access denied");
    }

    return {
      accessToken: await createAccessToken(userId, sessionId, tenantId),
      tenant: publicTenant(selection.membership.tenant),
    };
  }

  async activeMembership(userId: string, tenantId: string): Promise<MembershipRecord> {
    const membership = await this.repository.findActiveMembership(userId, tenantId);
    if (!membership || membership.role.systemRole || membership.role.tenantId !== tenantId) {
      throw new HttpError(403, "Tenant access denied");
    }
    return membership;
  }

  private async toAuthSession(
    user: AuthUserRecord,
    session: RefreshSessionRecord,
    memberships: MembershipRecord[],
    refreshToken: string,
    csrfToken: string,
  ): Promise<AuthSessionResult> {
    const selectedMembership = memberships.find(
      (membership) => membership.tenant.id === session.activeTenantId,
    );
    const activeTenant = selectedMembership ? publicTenant(selectedMembership.tenant) : null;

    return {
      accessToken: await createAccessToken(user.id, session.id, session.activeTenantId),
      refreshToken,
      csrfToken,
      refreshExpiresAt: session.expiresAt,
      user: publicUser(user),
      memberships: memberships.map(publicMembership),
      activeTenant,
      sessionId: session.id,
    };
  }
}
