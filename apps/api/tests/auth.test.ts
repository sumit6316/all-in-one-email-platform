import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { after, before, test } from "node:test";
import type { Server } from "node:http";
import type {
  AuthRepository,
  CreateSessionInput,
  RegisterAccountInput,
  RegistrationRecord,
  RotateSessionResult,
  SelectTenantResult,
} from "../src/auth/auth.repository.ts";
import type {
  AuthUserRecord,
  MembershipRecord,
  RefreshSessionRecord,
  SessionWithUser,
  TenantRecord,
} from "../src/auth/auth.types.ts";

process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "silent";
process.env.DATABASE_URL ??= "postgresql://test:test@localhost/test";
process.env.DIRECT_URL ??= "postgresql://test:test@localhost/test";
process.env.JWT_ACCESS_SECRET ??= randomBytes(32).toString("base64url");
process.env.BCRYPT_ROUNDS ??= "10";

const origin = "http://localhost:5173";
const refreshCookieName = "aio_refresh";
const csrfCookieName = "aio_csrf";

let AuthServiceClass: typeof import("../src/auth/auth.service.ts").AuthService;
let createApp: typeof import("../src/app.ts").createApp;
let verifyAccessToken: typeof import("../src/auth/token-service.ts").verifyAccessToken;
let createAccessToken: typeof import("../src/auth/token-service.ts").createAccessToken;
let SignJWT: typeof import("jose").SignJWT;

before(async () => {
  ({ AuthService: AuthServiceClass } = await import("../src/auth/auth.service.ts"));
  ({ createApp } = await import("../src/app.ts"));
  ({ verifyAccessToken } = await import("../src/auth/token-service.ts"));
  ({ createAccessToken } = await import("../src/auth/token-service.ts"));
  ({ SignJWT } = await import("jose"));
});

class MemoryAuthRepository implements AuthRepository {
  readonly users = new Map<string, AuthUserRecord>();
  readonly usersByEmail = new Map<string, string>();
  readonly memberships = new Map<string, MembershipRecord[]>();
  readonly sessions = new Map<string, RefreshSessionRecord>();
  readonly sessionIdByHash = new Map<string, string>();

  async register(input: RegisterAccountInput): Promise<RegistrationRecord> {
    if (this.usersByEmail.has(input.email)) {
      throw { code: "P2002" };
    }

    const user: AuthUserRecord = {
      id: input.userId,
      emailNormalized: input.email,
      name: input.name,
      passwordHash: input.passwordHash,
      status: "active",
    };
    const tenant: TenantRecord = {
      id: randomUUID(),
      name: input.tenantName,
      slug: input.tenantSlug,
      status: "active",
    };
    const membership: MembershipRecord = {
      id: randomUUID(),
      status: "active",
      tenant,
      role: {
        id: randomUUID(),
        name: "owner",
        tenantId: tenant.id,
        systemRole: false,
        permissions: [],
      },
    };
    const session = this.addSession({
      ...input.session,
      userId: input.userId,
      activeTenantId: tenant.id,
    });

    this.users.set(user.id, user);
    this.usersByEmail.set(user.emailNormalized, user.id);
    this.memberships.set(user.id, [membership]);
    return { user, tenant, membership, session };
  }

  async findUserByEmail(email: string): Promise<AuthUserRecord | null> {
    const id = this.usersByEmail.get(email);
    const user = id ? this.users.get(id) : undefined;
    return user ? { ...user } : null;
  }

  async findActiveUser(userId: string): Promise<AuthUserRecord | null> {
    const user = this.users.get(userId);
    return user?.status === "active" ? { ...user } : null;
  }

  async validateActiveSession(
    sessionId: string,
    userId: string,
    now: Date,
  ): Promise<boolean> {
    const session = this.sessions.get(sessionId);
    const user = this.users.get(userId);
    return Boolean(
      session &&
        session.userId === userId &&
        !session.revokedAt &&
        session.expiresAt > now &&
        user?.status === "active",
    );
  }

  async findUserProfile(
    userId: string,
  ): Promise<{ user: AuthUserRecord; memberships: MembershipRecord[] } | null> {
    const user = this.users.get(userId);
    if (!user) return null;
    return {
      user: { ...user },
      memberships: (this.memberships.get(userId) ?? []).filter(
        (membership) => membership.status === "active" && membership.tenant.status === "active",
      ),
    };
  }

  async createSession(input: CreateSessionInput): Promise<RefreshSessionRecord> {
    return this.addSession(input);
  }

  async findSessionByTokenHash(tokenHash: string): Promise<SessionWithUser | null> {
    const sessionId = this.sessionIdByHash.get(tokenHash);
    const session = sessionId ? this.sessions.get(sessionId) : undefined;
    const user = session ? this.users.get(session.userId) : undefined;
    return session && user
      ? { session: { ...session }, userStatus: user.status }
      : null;
  }

  async rotateSession(
    current: RefreshSessionRecord,
    next: CreateSessionInput,
    now: Date,
  ): Promise<RotateSessionResult> {
    const existing = this.sessions.get(current.id);
    if (!existing || existing.revokedAt || existing.expiresAt <= now) {
      return { kind: "invalid" };
    }
    if (this.users.get(existing.userId)?.status !== "active") {
      return { kind: "invalid" };
    }

    existing.revokedAt = now;
    const successor = this.addSession({
      ...next,
      userId: existing.userId,
      familyId: existing.familyId,
      activeTenantId: existing.activeTenantId,
    });
    existing.replacedBySessionId = successor.id;
    return { kind: "rotated", session: successor };
  }

  async selectTenantForSession(
    sessionId: string,
    userId: string,
    tenantId: string,
    now: Date,
  ): Promise<SelectTenantResult> {
    const session = this.sessions.get(sessionId);
    if (
      !session ||
      session.userId !== userId ||
      session.revokedAt ||
      session.expiresAt <= now ||
      this.users.get(userId)?.status !== "active"
    ) {
      return { kind: "unauthorized" };
    }

    const membership = (this.memberships.get(userId) ?? []).find(
      (candidate) =>
        candidate.tenant.id === tenantId &&
        candidate.status === "active" &&
        candidate.tenant.status === "active" &&
        candidate.role.tenantId === tenantId &&
        !candidate.role.systemRole,
    );
    if (!membership) return { kind: "forbidden" };
    session.activeTenantId = tenantId;
    return { kind: "selected", membership };
  }

  async revokeSessionFamily(familyId: string, revokedAt: Date): Promise<void> {
    for (const session of this.sessions.values()) {
      if (session.familyId === familyId && !session.revokedAt) {
        session.revokedAt = revokedAt;
      }
    }
  }

  async revokeSessionByTokenHash(tokenHash: string, revokedAt: Date): Promise<void> {
    const sessionId = this.sessionIdByHash.get(tokenHash);
    const session = sessionId ? this.sessions.get(sessionId) : undefined;
    if (session && !session.revokedAt) session.revokedAt = revokedAt;
  }

  async listActiveMemberships(userId: string): Promise<MembershipRecord[]> {
    return (this.memberships.get(userId) ?? []).filter(
      (membership) => membership.status === "active" && membership.tenant.status === "active",
    );
  }

  async findActiveMembership(userId: string, tenantId: string): Promise<MembershipRecord | null> {
    return (
      (this.memberships.get(userId) ?? []).find(
        (membership) =>
          membership.tenant.id === tenantId &&
          membership.status === "active" &&
          membership.tenant.status === "active",
      ) ?? null
    );
  }

  addMembership(userId: string, name: string): MembershipRecord {
    const membership: MembershipRecord = {
      id: randomUUID(),
      status: "active",
      tenant: {
        id: randomUUID(),
        name,
        slug: `${name.toLowerCase()}-${randomUUID().slice(0, 8)}`,
        status: "active",
      },
      role: {
        id: randomUUID(),
        name: "operator",
        tenantId: randomUUID(),
        systemRole: false,
        permissions: [],
      },
    };
    membership.role.tenantId = membership.tenant.id;
    this.memberships.set(userId, [...(this.memberships.get(userId) ?? []), membership]);
    return membership;
  }

  private addSession(input: CreateSessionInput): RefreshSessionRecord {
    const session: RefreshSessionRecord = {
      ...input,
      createdAt: new Date(),
      revokedAt: null,
      replacedBySessionId: null,
    };
    this.sessions.set(session.id, session);
    this.sessionIdByHash.set(session.tokenHash, session.id);
    return { ...session };
  }

  private copyUser(user: AuthUserRecord | null): AuthUserRecord | null {
    return user ? { ...user } : null;
  }
}

async function withServer<T>(
  repository: AuthRepository,
  run: (baseUrl: string) => Promise<T>,
): Promise<T> {
  const service = new AuthServiceClass(repository);
  const server: Server = createApp(undefined, service).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Test server did not bind to a TCP address.");
  }

  try {
    return await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

function requestHeaders(): HeadersInit {
  return {
    origin,
    "content-type": "application/json",
  };
}

function cookiePair(setCookie: string, name: string): string {
  const cookie = setCookie.split(";")[0];
  if (!cookie) throw new Error("Missing cookie header value.");
  assert.ok(cookie.startsWith(`${name}=`));
  return cookie;
}

test("registration creates a tenant-owned owner membership and returns no refresh secret", async () => {
  const repository = new MemoryAuthRepository();
  await withServer(repository, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: requestHeaders(),
      body: JSON.stringify({
        name: "Example User",
        email: "Example@Example.com",
        password: "A-very-strong-password-123",
        tenantName: "Example Company",
      }),
    });
    const body = await response.json();

    assert.equal(response.status, 201);
    assert.equal(body.user.email, "example@example.com");
    assert.equal(body.memberships[0].role.name, "owner");
    assert.deepEqual(repository.memberships.values().next().value?.[0]?.role.permissions, []);
    assert.equal("refreshToken" in body, false);
    assert.equal("passwordHash" in body.user, false);
    assert.ok(response.headers.getSetCookie().some((cookie) => cookie.includes("HttpOnly")));
    assert.equal(repository.sessions.size, 1);
    assert.notEqual(
      [...repository.sessions.values()][0]?.tokenHash,
      cookiePair(response.headers.getSetCookie()[0] ?? "", refreshCookieName).split("=")[1],
    );
  });
});

test("registration validates input and handles duplicate email without exposing account details", async () => {
  const repository = new MemoryAuthRepository();
  await withServer(repository, async (baseUrl) => {
    const post = (body: object) =>
      fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: requestHeaders(),
        body: JSON.stringify(body),
      });

    const invalidEmail = await post({
      name: "Example",
      email: "bad",
      password: "A-very-strong-password-123",
      tenantName: "Example",
    });
    assert.equal(invalidEmail.status, 400);

    const weakPassword = await post({
      name: "Example",
      email: "person@example.com",
      password: "weak",
      tenantName: "Example",
    });
    assert.equal(weakPassword.status, 400);

    const validBody = {
      name: "Example",
      email: "person@example.com",
      password: "A-very-strong-password-123",
      tenantName: "Example",
    };
    assert.equal((await post(validBody)).status, 201);
    const duplicate = await post(validBody);
    assert.equal(duplicate.status, 409);
    assert.equal((await duplicate.json()).message, "Unable to register with the provided information");
  });
});

test("login uses a generic failure and refresh rotates the HttpOnly cookie", async () => {
  const repository = new MemoryAuthRepository();
  await withServer(repository, async (baseUrl) => {
    const registration = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: requestHeaders(),
      body: JSON.stringify({
        name: "Example User",
        email: "person@example.com",
        password: "A-very-strong-password-123",
        tenantName: "Example Company",
      }),
    });
    const registrationBody = await registration.json();
    const cookies = registration.headers.getSetCookie();
    const refreshCookie = cookies.find((cookie) => cookie.startsWith(`${refreshCookieName}=`));
    const csrfCookie = cookies.find((cookie) => cookie.startsWith(`${csrfCookieName}=`));
    assert.ok(refreshCookie);
    assert.ok(csrfCookie);

    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: requestHeaders(),
      body: JSON.stringify({ email: "missing@example.com", password: "wrong-password" }),
    });
    assert.equal(badLogin.status, 401);
    assert.equal((await badLogin.json()).message, "Invalid email or password");

    const refresh = await fetch(`${baseUrl}/api/auth/refresh`, {
      method: "POST",
      headers: {
        ...requestHeaders(),
        cookie: `${cookiePair(refreshCookie, refreshCookieName)}; ${cookiePair(csrfCookie, csrfCookieName)}`,
        "x-csrf-token": registrationBody.csrfToken,
      },
    });
    assert.equal(refresh.status, 200);
    const rotatedCookies = refresh.headers.getSetCookie();
    const rotatedRefresh = rotatedCookies.find((cookie) => cookie.startsWith(`${refreshCookieName}=`));
    assert.ok(rotatedRefresh);
    assert.notEqual(
      cookiePair(rotatedRefresh, refreshCookieName),
      cookiePair(refreshCookie, refreshCookieName),
    );
    assert.equal(repository.sessions.size, 2);
    assert.ok([...repository.sessions.values()][0]?.revokedAt);
  });
});

test("overlapping refresh requests consume a token once without revoking the winner", async () => {
  const repository = new MemoryAuthRepository();
  const service = new AuthServiceClass(repository);
  const registered = await service.register({
    name: "Session User",
    email: "session@example.com",
    password: "A-very-strong-password-123",
    tenantName: "Session Tenant",
  });

  await assert.rejects(
    service.refresh(registered.refreshToken, "incorrect-csrf-token"),
    (error: unknown) => error instanceof Error && error.message === "Invalid CSRF token",
  );

  const attempts = await Promise.allSettled([
    service.refresh(registered.refreshToken, registered.csrfToken),
    service.refresh(registered.refreshToken, registered.csrfToken),
  ]);
  assert.equal(attempts.filter((attempt) => attempt.status === "fulfilled").length, 1);
  assert.equal(attempts.filter((attempt) => attempt.status === "rejected").length, 1);
  assert.equal(repository.sessions.size, 2);
  assert.equal([...repository.sessions.values()].filter((session) => !session.revokedAt).length, 1);
});

test("confirmed refresh-token reuse revokes every active session in its family", async () => {
  const repository = new MemoryAuthRepository();
  const service = new AuthServiceClass(repository);
  const registered = await service.register({
    name: "Replay User",
    email: "replay@example.com",
    password: "A-very-strong-password-123",
    tenantName: "Replay Tenant",
  });

  await service.refresh(registered.refreshToken, registered.csrfToken);
  await assert.rejects(
    service.refresh(registered.refreshToken, registered.csrfToken),
    (error: unknown) =>
      error instanceof Error && error.message === "Invalid or expired refresh token",
  );
  assert.ok([...repository.sessions.values()].every((session) => session.revokedAt));
});

test("tenant selection is membership-scoped and the access token carries only the selected tenant context", async () => {
  const repository = new MemoryAuthRepository();
  const service = new AuthServiceClass(repository);
  const registration = await service.register({
    name: "Multi Tenant User",
    email: "multi@example.com",
    password: "A-very-strong-password-123",
    tenantName: "First Tenant",
  });
  const userId = [...repository.users.values()][0]?.id;
  assert.ok(userId);
  const secondMembership = repository.addMembership(userId, "Second Tenant");

  const profile = await service.currentUser(userId, registration.activeTenant?.id ?? null);
  assert.equal(profile.memberships.length, 2);

  await assert.rejects(
    service.selectTenant(userId, registration.sessionId, randomUUID()),
    (error: unknown) => error instanceof Error && error.message === "Tenant access denied",
  );
  const selected = await service.selectTenant(userId, registration.sessionId, secondMembership.tenant.id);
  const claims = await verifyAccessToken(selected.accessToken);
  assert.equal(claims.userId, userId);
  assert.equal(claims.activeTenantId, secondMembership.tenant.id);
  assert.equal(claims.sessionId, registration.sessionId);
});

test("tenant selection rejects a disabled membership or suspended tenant", async () => {
  const repository = new MemoryAuthRepository();
  const service = new AuthServiceClass(repository);
  const registration = await service.register({
    name: "Tenant State User",
    email: "tenant-state@example.com",
    password: "A-very-strong-password-123",
    tenantName: "Tenant State",
  });
  const userId = registration.user.id;
  const membership = repository.memberships.get(userId)?.[0];
  assert.ok(membership);

  membership.status = "disabled";
  await assert.rejects(
    service.selectTenant(userId, registration.sessionId, membership.tenant.id),
    (error: unknown) => error instanceof Error && error.message === "Tenant access denied",
  );

  membership.status = "active";
  membership.tenant.status = "suspended";
  await assert.rejects(
    service.selectTenant(userId, registration.sessionId, membership.tenant.id),
    (error: unknown) => error instanceof Error && error.message === "Tenant access denied",
  );
});

test("access tokens require an active matching session, user, and tenant membership", async () => {
  const repository = new MemoryAuthRepository();
  const service = new AuthServiceClass(repository);
  const registered = await service.register({
    name: "Session Validation User",
    email: "session-validation@example.com",
    password: "A-very-strong-password-123",
    tenantName: "Session Validation",
  });
  const other = await service.register({
    name: "Other User",
    email: "other-session@example.com",
    password: "A-very-strong-password-123",
    tenantName: "Other Tenant",
  });
  const alternateMembership = repository.addMembership(
    registered.user.id,
    "Alternate Tenant",
  );

  await withServer(repository, async (baseUrl) => {
    const requestWithToken = (token: string) =>
      fetch(`${baseUrl}/api/auth/me`, {
        headers: { authorization: `Bearer ${token}` },
      });

    assert.equal((await requestWithToken(registered.accessToken)).status, 200);

    const membership = repository.memberships.get(registered.user.id)?.[0];
    assert.ok(membership);
    membership.status = "disabled";
    assert.equal((await requestWithToken(registered.accessToken)).status, 403);

    const switchTenant = await fetch(`${baseUrl}/api/auth/tenant/select`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${registered.accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ tenantId: alternateMembership.tenant.id }),
    });
    assert.equal(switchTenant.status, 200);
    const switched = await switchTenant.json();
    assert.equal(
      (await verifyAccessToken(switched.accessToken)).activeTenantId,
      alternateMembership.tenant.id,
    );
    membership.status = "active";

    const mismatchedToken = await createAccessToken(
      other.user.id,
      registered.sessionId,
      null,
    );
    assert.equal((await requestWithToken(mismatchedToken)).status, 401);

    const session = repository.sessions.get(registered.sessionId);
    assert.ok(session);
    session.revokedAt = new Date();
    assert.equal((await requestWithToken(registered.accessToken)).status, 401);

    session.revokedAt = null;
    session.expiresAt = new Date(Date.now() - 1);
    assert.equal((await requestWithToken(registered.accessToken)).status, 401);

    session.expiresAt = new Date(Date.now() + 60_000);
    const user = repository.users.get(registered.user.id);
    assert.ok(user);
    user.status = "disabled";
    assert.equal((await requestWithToken(registered.accessToken)).status, 401);
  });
});

test("authentication rejects invalid, expired, wrong-issuer and unsupported-algorithm JWTs", async () => {
  const invalid = await verifyAccessToken("not.a.jwt").then(
    () => false,
    () => true,
  );
  assert.equal(invalid, true);

  const secret = new TextEncoder().encode(process.env.JWT_ACCESS_SECRET);
  const identity = {
    sid: randomUUID(),
    tenantId: randomUUID(),
  };
  const expired = await new SignJWT(identity)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("all-in-one-email-api")
    .setAudience("all-in-one-email-web")
    .setSubject(randomUUID())
    .setIssuedAt()
    .setExpirationTime("0s")
    .sign(secret);
  await assert.rejects(verifyAccessToken(expired));

  const wrongIssuer = await new SignJWT(identity)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("wrong-issuer")
    .setAudience("all-in-one-email-web")
    .setSubject(randomUUID())
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(secret);
  await assert.rejects(verifyAccessToken(wrongIssuer));

  const unsupportedAlgorithm = await new SignJWT(identity)
    .setProtectedHeader({ alg: "HS512" })
    .setIssuer("all-in-one-email-api")
    .setAudience("all-in-one-email-web")
    .setSubject(randomUUID())
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(secret);
  await assert.rejects(verifyAccessToken(unsupportedAlgorithm));
});

test("tenant API routes reject unauthenticated requests and expose only active memberships", async () => {
  const repository = new MemoryAuthRepository();
  await withServer(repository, async (baseUrl) => {
    const registration = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: requestHeaders(),
      body: JSON.stringify({
        name: "Route User",
        email: "route@example.com",
        password: "A-very-strong-password-123",
        tenantName: "Route Tenant",
      }),
    });
    const body = await registration.json();

    const anonymous = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(anonymous.status, 401);

    const response = await fetch(`${baseUrl}/api/auth/tenants`, {
      headers: { authorization: `Bearer ${body.accessToken}` },
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).tenants.length, 1);
  });
});

test("login rate limiting and strict origin checks reject abusive and cross-origin requests", async () => {
  const repository = new MemoryAuthRepository();
  await withServer(repository, async (baseUrl) => {
    const wrongOrigin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://attacker.example",
      },
      body: JSON.stringify({ email: "person@example.com", password: "wrong-password" }),
    });
    assert.equal(wrongOrigin.status, 403);

    let response: Response | undefined;
    for (let attempt = 0; attempt < 11; attempt += 1) {
      response = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: requestHeaders(),
        body: JSON.stringify({ email: "missing@example.com", password: "wrong-password" }),
      });
    }
    assert.equal(response?.status, 429);
  });
});

test("logout revokes the current session and clears both cookies", async () => {
  const repository = new MemoryAuthRepository();
  await withServer(repository, async (baseUrl) => {
    const registration = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: requestHeaders(),
      body: JSON.stringify({
        name: "Logout User",
        email: "logout@example.com",
        password: "A-very-strong-password-123",
        tenantName: "Logout Tenant",
      }),
    });
    const body = await registration.json();
    const cookies = registration.headers.getSetCookie();
    const refresh = cookies.find((cookie) => cookie.startsWith(`${refreshCookieName}=`));
    const csrf = cookies.find((cookie) => cookie.startsWith(`${csrfCookieName}=`));
    assert.ok(refresh);
    assert.ok(csrf);

    const logout = await fetch(`${baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: {
        ...requestHeaders(),
        cookie: `${cookiePair(refresh, refreshCookieName)}; ${cookiePair(csrf, csrfCookieName)}`,
        "x-csrf-token": body.csrfToken,
      },
    });
    assert.equal(logout.status, 204);
    assert.ok([...repository.sessions.values()][0]?.revokedAt);
    assert.equal(logout.headers.getSetCookie().length, 2);
    const accessAfterLogout = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { authorization: `Bearer ${body.accessToken}` },
    });
    assert.equal(accessAfterLogout.status, 401);
  });
});
