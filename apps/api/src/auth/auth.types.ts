export type AccountStatus = "active" | "disabled" | "deleted";
export type TenantStatus = "active" | "suspended" | "deleted";
export type MembershipStatus = "active" | "invited" | "disabled";

export interface AuthUserRecord {
  id: string;
  emailNormalized: string;
  name: string;
  status: AccountStatus;
  passwordHash: string | null;
}

export interface TenantRecord {
  id: string;
  name: string;
  slug: string;
  status: TenantStatus;
}

export interface RoleRecord {
  id: string;
  name: string;
  tenantId: string | null;
  systemRole: boolean;
  permissions: unknown;
}

export interface MembershipRecord {
  id: string;
  status: MembershipStatus;
  tenant: TenantRecord;
  role: RoleRecord;
}

export interface RefreshSessionRecord {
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
}

export interface SessionWithUser {
  session: RefreshSessionRecord;
  userStatus: AccountStatus;
}

export interface AuthenticatedContext {
  userId: string;
  sessionId: string;
  activeTenantId: string | null;
}

export interface TenantAuthorizationContext {
  tenantId: string;
  membershipId: string;
  role: RoleRecord;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
}

export interface PublicTenant {
  id: string;
  name: string;
  slug: string;
}

export interface PublicMembership {
  id: string;
  tenant: PublicTenant;
  role: {
    name: string;
    systemRole: boolean;
  };
}

declare global {
  namespace Express {
    interface Request {
      authContext?: AuthenticatedContext;
      tenantContext?: TenantAuthorizationContext;
    }
  }
}

export {};
