import type {
  AuthUserRecord,
  MembershipRecord,
  RefreshSessionRecord,
  SessionWithUser,
  TenantRecord,
} from "./auth.types.ts";

export interface CreateSessionInput {
  id: string;
  userId: string;
  tokenHash: string;
  csrfTokenHash: string;
  familyId: string;
  activeTenantId: string | null;
  expiresAt: Date;
}

export interface RegisterAccountInput {
  userId: string;
  name: string;
  email: string;
  passwordHash: string;
  tenantName: string;
  tenantSlug: string;
  session: CreateSessionInput;
}

export interface RegistrationRecord {
  user: AuthUserRecord;
  tenant: TenantRecord;
  membership: MembershipRecord;
  session: RefreshSessionRecord;
}

export type RotateSessionResult =
  | { kind: "rotated"; session: RefreshSessionRecord }
  | { kind: "reused" }
  | { kind: "invalid" }
  | { kind: "conflict" };

export type SelectTenantResult =
  | { kind: "selected"; membership: MembershipRecord }
  | { kind: "unauthorized" }
  | { kind: "forbidden" }
  | { kind: "conflict" };

export interface AuthRepository {
  register(input: RegisterAccountInput): Promise<RegistrationRecord>;
  findUserByEmail(email: string): Promise<AuthUserRecord | null>;
  findActiveUser(userId: string): Promise<AuthUserRecord | null>;
  validateActiveSession(sessionId: string, userId: string, now: Date): Promise<boolean>;
  findUserProfile(userId: string): Promise<{
    user: AuthUserRecord;
    memberships: MembershipRecord[];
  } | null>;
  createSession(input: CreateSessionInput): Promise<RefreshSessionRecord>;
  findSessionByTokenHash(tokenHash: string): Promise<SessionWithUser | null>;
  rotateSession(
    current: RefreshSessionRecord,
    next: CreateSessionInput,
    now: Date,
  ): Promise<RotateSessionResult>;
  selectTenantForSession(
    sessionId: string,
    userId: string,
    tenantId: string,
    now: Date,
  ): Promise<SelectTenantResult>;
  revokeSessionFamily(familyId: string, revokedAt: Date): Promise<void>;
  revokeSessionByTokenHash(tokenHash: string, revokedAt: Date): Promise<void>;
  listActiveMemberships(userId: string): Promise<MembershipRecord[]>;
  findActiveMembership(userId: string, tenantId: string): Promise<MembershipRecord | null>;
}
