import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { before, test } from "node:test";
import type {
  Authenticator,
} from "../src/auth/auth.middleware.ts";
import type { MembershipRecord } from "../src/auth/auth.types.ts";
import type {
  EmailAccountRepository,
  SaveGoogleAccountInput,
  StoredEmailAccount,
} from "../src/modules/email-accounts/email-account.repository.ts";
import type {
  EmailAccountView,
} from "../src/modules/email-accounts/email-account.types.ts";
import type {
  InboundEmailProcessor,
  InboundThreadResult,
} from "../src/modules/inbound-emails/inbound-email.types.ts";
import type {
  CreateOAuthStateInput,
  ConsumedOAuthState,
  OAuthStateStore,
} from "../src/modules/email-accounts/oauth/oauth-state.types.ts";

process.env.NODE_ENV ??= "test";
process.env.LOG_LEVEL ??= "silent";
process.env.DATABASE_URL ??= "postgresql://test:test@localhost/test";
process.env.DIRECT_URL ??= "postgresql://test:test@localhost/test";
process.env.JWT_ACCESS_SECRET ??= randomBytes(32).toString("base64url");
process.env.BCRYPT_ROUNDS ??= "10";

const KEY = Buffer.alloc(32, 0x31).toString("base64");
const KEY_VERSION = "test-v1";
const TENANT_ID = "90000000-0000-4000-8000-000000000001";
const SESSION_ID = "90000000-0000-4000-8000-000000000002";
const USER_ID = "90000000-0000-4000-8000-000000000003";
const CONNECT_PERMISSION = "email-accounts:connect";
const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";

let CredentialEncryptionService: typeof import("../src/modules/email-accounts/security/credential-encryption.service.ts").CredentialEncryptionService;
let GoogleOAuthService: typeof import("../src/modules/email-accounts/oauth/google-oauth.service.ts").GoogleOAuthService;
let classifyGoogleAccountType: typeof import("../src/modules/email-accounts/oauth/google-oauth.service.ts").classifyGoogleAccountType;
let TokenRefreshService: typeof import("../src/modules/email-accounts/security/token-refresh.service.ts").TokenRefreshService;
let EmailAccountService: typeof import("../src/modules/email-accounts/email-account.service.ts").EmailAccountService;
let GmailClient: typeof import("../src/modules/email-accounts/gmail/gmail.client.ts").GmailClient;
let GmailProfileService: typeof import("../src/modules/email-accounts/gmail/gmail.profile.service.ts").GmailProfileService;
let GmailMessageService: typeof import("../src/modules/email-accounts/gmail/gmail.message.service.ts").GmailMessageService;
let GmailTokenService: typeof import("../src/modules/email-accounts/gmail/gmail.token.service.ts").GmailTokenService;
let HttpError: typeof import("../src/errors/http-error.ts").HttpError;
let requestUrlForLogging: typeof import("../src/middleware/request-logger.ts").requestUrlForLogging;
let normalizeGmailMessage: typeof import("../src/modules/email-accounts/gmail/gmail.message.service.ts").normalizeGmailMessage;
let googleOAuthCallbackSchema: typeof import("../src/modules/email-accounts/email-account.validation.ts").googleOAuthCallbackSchema;

before(async () => {
  ({ CredentialEncryptionService } = await import("../src/modules/email-accounts/security/credential-encryption.service.ts"));
  ({ GoogleOAuthService, classifyGoogleAccountType } = await import("../src/modules/email-accounts/oauth/google-oauth.service.ts"));
  ({ TokenRefreshService } = await import("../src/modules/email-accounts/security/token-refresh.service.ts"));
  ({ EmailAccountService } = await import("../src/modules/email-accounts/email-account.service.ts"));
  ({ GmailClient } = await import("../src/modules/email-accounts/gmail/gmail.client.ts"));
  ({ GmailProfileService } = await import("../src/modules/email-accounts/gmail/gmail.profile.service.ts"));
  ({ GmailMessageService } = await import("../src/modules/email-accounts/gmail/gmail.message.service.ts"));
  ({ GmailTokenService } = await import("../src/modules/email-accounts/gmail/gmail.token.service.ts"));
  ({ HttpError } = await import("../src/errors/http-error.ts"));
  ({ requestUrlForLogging } = await import("../src/middleware/request-logger.ts"));
  ({ normalizeGmailMessage } = await import("../src/modules/email-accounts/gmail/gmail.message.service.ts"));
  ({ googleOAuthCallbackSchema } = await import("../src/modules/email-accounts/email-account.validation.ts"));
});

class MemoryOAuthStateStore implements OAuthStateStore {
  private readonly userId: string;
  private record: (CreateOAuthStateInput & { id: string; userId: string; consumedAt: Date | null }) | null = null;

  constructor(userId = USER_ID) {
    this.userId = userId;
  }

  async create(input: CreateOAuthStateInput): Promise<void> {
    this.record = { ...input, id: randomUUID(), userId: this.userId, consumedAt: null };
  }

  async consume(stateHash: string, now: Date): Promise<ConsumedOAuthState | null> {
    const record = this.record;
    if (
      !record ||
      record.stateHash !== stateHash ||
      record.consumedAt ||
      record.expiresAt <= now
    ) {
      return null;
    }
    record.consumedAt = now;
    return {
      id: record.id,
      tenantId: record.tenantId,
      sessionId: record.sessionId,
      userId: record.userId,
      nonceHash: record.nonceHash,
      codeVerifierCiphertext: record.codeVerifierCiphertext,
      encryptionKeyVersion: record.encryptionKeyVersion,
      expiresAt: record.expiresAt,
    };
  }

  get created(): CreateOAuthStateInput | null {
    return this.record;
  }
}

function authService(permissions: string[] = [CONNECT_PERMISSION]): Authenticator {
  return {
    async authenticateSession(userId, sessionId) {
      assert.equal(userId, USER_ID);
      assert.equal(sessionId, SESSION_ID);
    },
    async activeMembership(userId, tenantId) {
      assert.equal(userId, USER_ID);
      return {
        id: randomUUID(),
        status: "active",
        tenant: { id: tenantId, name: "Test", slug: "test", status: "active" },
        role: {
          id: randomUUID(),
          name: "owner",
          tenantId,
          systemRole: false,
          permissions,
        },
      } satisfies MembershipRecord;
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createOAuthFixture(options: {
  fetchImplementation?: typeof fetch;
  identityEmail?: string;
  now?: () => Date;
  permissions?: string[];
} = {}) {
  const stateStore = new MemoryOAuthStateStore();
  const encryption = new CredentialEncryptionService({
    key: KEY,
    keyVersion: KEY_VERSION,
  });
  const currentTime = { value: new Date("2026-03-01T12:00:00.000Z") };
  const oauth = new GoogleOAuthService(stateStore, encryption, authService(options.permissions), {
    configuration: {
      clientId: "test-client",
      clientSecret: "test-secret",
      redirectUri: "https://api.example.test/api/email-accounts/google/callback",
    },
    fetchImplementation:
      options.fetchImplementation ??
      (async () =>
        jsonResponse({
          access_token: "mock-access-token",
          refresh_token: "mock-refresh-token",
          id_token: "mock-id-token",
          expires_in: 3600,
          scope: `openid email profile ${GMAIL_SCOPE}`,
        })),
    identityVerifier: async (_idToken, audience, expectedNonceHash) => {
      assert.equal(audience, "test-client");
      const nonce = new URLSearchParams(new URL(authorizationUrl).search).get("nonce");
      assert.ok(nonce);
      assert.equal(
        createHash("sha256").update(nonce).digest("hex"),
        expectedNonceHash,
      );
      return {
        subject: "google-subject-1",
        email: options.identityEmail ?? "person@gmail.com",
        name: "Test Person",
        accountType: classifyGoogleAccountType(
          options.identityEmail ?? "person@gmail.com",
          null,
        ),
      };
    },
    now: options.now ?? (() => currentTime.value),
  });
  let authorizationUrl = "";

  return {
    oauth,
    stateStore,
    encryption,
    currentTime,
    setAuthorizationUrl(value: string) {
      authorizationUrl = value;
    },
    async start() {
      authorizationUrl = await oauth.authorizationUrl({
        tenantId: TENANT_ID,
        sessionId: SESSION_ID,
      });
      return authorizationUrl;
    },
  };
}

class MemoryEmailAccountRepository implements EmailAccountRepository {
  readonly accounts = new Map<string, StoredEmailAccount>();
  refreshCount = 0;

  async list(tenantId: string): Promise<EmailAccountView[]> {
    return [...this.accounts.values()]
      .filter((account) => account.tenantId === tenantId)
      .map((account) => this.view(account));
  }

  async get(tenantId: string, accountId: string): Promise<StoredEmailAccount | null> {
    const account = this.accounts.get(accountId);
    return account?.tenantId === tenantId ? { ...account } : null;
  }

  async findGoogleAccount(
    tenantId: string,
    externalAccountId: string,
    email: string,
  ): Promise<StoredEmailAccount | null> {
    const account = [...this.accounts.values()].find(
      (candidate) =>
        candidate.tenantId === tenantId &&
        (candidate.externalAccountId === externalAccountId || candidate.email === email),
    );
    return account ? { ...account } : null;
  }

  async saveGoogleAccount(input: SaveGoogleAccountInput): Promise<EmailAccountView> {
    const existing = await this.findGoogleAccount(
      input.tenantId,
      input.externalAccountId,
      input.email,
    );
    const id = existing?.id ?? randomUUID();
    const now = new Date();
    const account: StoredEmailAccount = {
      id,
      tenantId: input.tenantId,
      email: input.email,
      displayName: input.displayName,
      provider: "gmail",
      googleAccountType: input.accountType,
      status: "connected",
      externalAccountId: input.externalAccountId,
      oauthCredentialsCiphertext: input.credentialsCiphertext,
      oauthCredentialKeyVersion: input.credentialKeyVersion,
      oauthTokenExpiresAt: input.tokenExpiresAt,
      oauthRefreshLeaseId: null,
      oauthRefreshLeaseUntil: null,
      syncCursor: null,
      lastSyncedAt: null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.accounts.set(id, account);
    return this.view(account);
  }

  async acquireRefreshLease(
    tenantId: string,
    accountId: string,
    leaseId: string,
    now: Date,
    leaseUntil: Date,
  ): Promise<boolean> {
    const account = this.accounts.get(accountId);
    if (
      !account ||
      account.tenantId !== tenantId ||
      account.status !== "connected" ||
      (account.oauthRefreshLeaseUntil !== null &&
        account.oauthRefreshLeaseUntil >= now)
    ) {
      return false;
    }
    account.oauthRefreshLeaseId = leaseId;
    account.oauthRefreshLeaseUntil = leaseUntil;
    return true;
  }

  async updateRefreshedCredentials(
    tenantId: string,
    accountId: string,
    leaseId: string,
    ciphertext: string,
    keyVersion: string,
    expiresAt: Date,
  ): Promise<boolean> {
    const account = this.accounts.get(accountId);
    if (
      !account ||
      account.tenantId !== tenantId ||
      account.oauthRefreshLeaseId !== leaseId
    ) {
      return false;
    }
    account.oauthCredentialsCiphertext = ciphertext;
    account.oauthCredentialKeyVersion = keyVersion;
    account.oauthTokenExpiresAt = expiresAt;
    this.refreshCount += 1;
    return true;
  }

  async releaseRefreshLease(
    tenantId: string,
    accountId: string,
    leaseId: string,
  ): Promise<void> {
    const account = this.accounts.get(accountId);
    if (account?.tenantId === tenantId && account.oauthRefreshLeaseId === leaseId) {
      account.oauthRefreshLeaseId = null;
      account.oauthRefreshLeaseUntil = null;
    }
  }

  async markReauthorizationRequired(
    tenantId: string,
    accountId: string,
    leaseId: string,
  ): Promise<void> {
    const account = this.accounts.get(accountId);
    if (account?.tenantId === tenantId && account.oauthRefreshLeaseId === leaseId) {
      account.status = "error";
      account.oauthCredentialsCiphertext = null;
      account.oauthCredentialKeyVersion = null;
      account.oauthTokenExpiresAt = null;
      account.oauthRefreshLeaseId = null;
      account.oauthRefreshLeaseUntil = null;
    }
  }

  async disconnect(tenantId: string, accountId: string): Promise<boolean> {
    const account = this.accounts.get(accountId);
    if (!account || account.tenantId !== tenantId) return false;
    account.status = "disconnected";
    account.oauthCredentialsCiphertext = null;
    account.oauthCredentialKeyVersion = null;
    account.oauthTokenExpiresAt = null;
    account.oauthRefreshLeaseId = null;
    account.oauthRefreshLeaseUntil = null;
    return true;
  }

  async saveSyncCursor(): Promise<boolean> {
    return true;
  }

  async saveSyncTimestamp(): Promise<boolean> {
    return true;
  }

  async markAccountReauthorizationRequired(
    tenantId: string,
    accountId: string,
  ): Promise<void> {
    const account = this.accounts.get(accountId);
    if (account?.tenantId === tenantId && account.status === "connected") {
      account.status = "error";
      account.oauthCredentialsCiphertext = null;
      account.oauthCredentialKeyVersion = null;
      account.oauthTokenExpiresAt = null;
    }
  }

  private view(account: StoredEmailAccount): EmailAccountView {
    return {
      id: account.id,
      email: account.email,
      displayName: account.displayName,
      provider: "gmail",
      googleAccountType: account.googleAccountType,
      status: account.status,
      lastSyncedAt: account.lastSyncedAt,
      createdAt: account.createdAt,
      updatedAt: account.updatedAt,
    };
  }
}

class MemoryInboundEmailProcessor implements InboundEmailProcessor {
  async processThread(
    _context: { tenantId: string; emailAccountId: string },
    messages: unknown[],
  ): Promise<InboundThreadResult> {
    return {
      createdCount: messages.length,
      duplicateCount: 0,
      conversationId: null,
    };
  }
}

test("credential encryption authenticates ciphertext and associated data", async () => {
  const encryption = new CredentialEncryptionService({ key: KEY, keyVersion: KEY_VERSION });
  const encrypted = encryption.encrypt("private-token", "tenant:account");
  assert.notEqual(encrypted.ciphertext, "private-token");
  assert.equal(
    encryption.decrypt(encrypted.ciphertext, encrypted.keyVersion, "tenant:account"),
    "private-token",
  );
  assert.throws(
    () => encryption.decrypt(encrypted.ciphertext, encrypted.keyVersion, "other-tenant"),
    HttpError,
  );
  assert.throws(
    () => encryption.decrypt(encrypted.ciphertext, "old-key-version", "tenant:account"),
    HttpError,
  );
});

test("OAuth URL stores only hashed state and encrypted PKCE material", async () => {
  const fixture = createOAuthFixture();
  const url = new URL(await fixture.start());
  const state = url.searchParams.get("state");
  const nonce = url.searchParams.get("nonce");
  assert.ok(state);
  assert.ok(nonce);
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("include_granted_scopes"), "true");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.ok(url.searchParams.get("scope")?.includes(GMAIL_SCOPE));
  assert.ok(
    url.searchParams
      .get("scope")
      ?.includes("https://www.googleapis.com/auth/gmail.send"),
  );
  assert.equal(fixture.stateStore.created?.stateHash, createHash("sha256").update(state).digest("hex"));
  assert.notEqual(fixture.stateStore.created?.stateHash, state);
  assert.notEqual(fixture.stateStore.created?.codeVerifierCiphertext, state);
});

test("OAuth callback verifies binding, grants, and consumes state once", async () => {
  let tokenExchangeCount = 0;
  const fixture = createOAuthFixture({
    fetchImplementation: async () => {
      tokenExchangeCount += 1;
      return jsonResponse({
        access_token: "access",
        refresh_token: "refresh",
        id_token: "id-token",
        expires_in: 3600,
        scope: `openid email profile ${GMAIL_SCOPE}`,
      });
    },
  });
  const url = new URL(await fixture.start());
  fixture.setAuthorizationUrl(url.toString());
  const result = await fixture.oauth.complete({ state: url.searchParams.get("state")!, code: "one-time-code" });
  assert.equal(result.tenantId, TENANT_ID);
  assert.equal(result.userId, USER_ID);
  assert.equal(result.sessionId, SESSION_ID);
  assert.equal(result.identity.accountType, "consumer");
  assert.equal(result.tokens.refreshToken, "refresh");
  await assert.rejects(
    fixture.oauth.complete({ state: url.searchParams.get("state")!, code: "replay" }),
    (error: unknown) => error instanceof HttpError && error.statusCode === 400,
  );
  assert.equal(tokenExchangeCount, 1);
});

test("expired OAuth state and denied authorization do not exchange tokens", async () => {
  const expired = createOAuthFixture();
  const expiredUrl = new URL(await expired.start());
  expired.currentTime.value = new Date(expired.currentTime.value.getTime() + 11 * 60_000);
  await assert.rejects(
    expired.oauth.complete({ state: expiredUrl.searchParams.get("state")!, code: "code" }),
    (error: unknown) => error instanceof HttpError && error.statusCode === 400,
  );

  let tokenExchangeCount = 0;
  const denied = createOAuthFixture({
    fetchImplementation: async () => {
      tokenExchangeCount += 1;
      return jsonResponse({});
    },
  });
  const deniedUrl = new URL(await denied.start());
  await assert.rejects(
    denied.oauth.complete({
      state: deniedUrl.searchParams.get("state")!,
      providerError: "access_denied",
    }),
    (error: unknown) => error instanceof HttpError && error.statusCode === 400,
  );
  assert.equal(tokenExchangeCount, 0);
});

test("OAuth callback rechecks tenant permission before exchanging code", async () => {
  const fixture = createOAuthFixture({ permissions: [] });
  const url = new URL(await fixture.start());
  await assert.rejects(
    fixture.oauth.complete({ state: url.searchParams.get("state")!, code: "code" }),
    (error: unknown) => error instanceof HttpError && error.statusCode === 403,
  );
});

test("missing Google OAuth configuration is reported only when connection is attempted", async () => {
  const oauth = new GoogleOAuthService(
    new MemoryOAuthStateStore(),
    new CredentialEncryptionService({ key: KEY, keyVersion: KEY_VERSION }),
    authService(),
    { configuration: {} },
  );
  await assert.rejects(
    oauth.authorizationUrl({ tenantId: TENANT_ID, sessionId: SESSION_ID }),
    (error: unknown) =>
      error instanceof HttpError &&
      error.statusCode === 503 &&
      error.expose === true,
  );
});

test("Google account classification requires verified hosted-domain evidence", async () => {
  assert.equal(classifyGoogleAccountType("user@gmail.com", null), "consumer");
  assert.equal(classifyGoogleAccountType("user@company.example", "company.example"), "workspace");
  assert.equal(classifyGoogleAccountType("user@company.example", null), "unknown");
});

test("Gmail normalization retains all exact participants and safe plain text", async () => {
  const message = normalizeGmailMessage(
    {
      id: "provider-message-1",
      threadId: "provider-thread-1",
      internalDate: "1772380800000",
      historyId: "history-1",
      labelIds: ["INBOX"],
      payload: {
        mimeType: "multipart/alternative",
        headers: [
          { name: "From", value: "Sender <sender@example.com>" },
          { name: "To", value: "First <first@example.com>, second@example.com" },
          { name: "Cc", value: "Cc Person <cc@example.com>" },
          { name: "Subject", value: "Hello" },
        ],
        parts: [
          {
            mimeType: "text/plain",
            body: { data: Buffer.from("Plain text").toString("base64url") },
          },
        ],
      },
    },
    "mailbox@gmail.com",
  );
  assert.ok(message);
  assert.deepEqual(message.participantEmails, [
    "sender@example.com",
    "first@example.com",
    "second@example.com",
    "cc@example.com",
  ]);
  assert.deepEqual(message.ccEmailNormalized, ["cc@example.com"]);
  assert.deepEqual(message.providerMetadata, {
    historyId: "history-1",
    labelIds: ["INBOX"],
  });
  assert.equal(message.toEmailNormalized, "first@example.com");
  assert.equal(message.bodyText, "Plain text");
  assert.equal(message.direction, "inbound");
});

test("OAuth callback accepts Google response metadata but uses only state, code, and error", async () => {
  const parsed = googleOAuthCallbackSchema.safeParse({
    state: "a".repeat(43),
    code: "authorization-code",
    scope: `openid ${GMAIL_SCOPE}`,
    authuser: "0",
    prompt: "consent",
    hd: "company.example",
  });
  assert.equal(parsed.success, true);
});

test("Gmail account creation, tenant isolation, and disconnect keep tokens private", async () => {
  const fixture = createOAuthFixture();
  const authorizationUrl = new URL(await fixture.start());
  fixture.setAuthorizationUrl(authorizationUrl.toString());
  const repository = new MemoryEmailAccountRepository();
  const encryption = fixture.encryption;
  const oauth = fixture.oauth;
  const gmailPaths: string[] = [];
  const gmailClient = new GmailClient(async (input) => {
    gmailPaths.push(new URL(String(input)).pathname);
    return jsonResponse({
      emailAddress: "person@gmail.com",
      messagesTotal: 0,
      threadsTotal: 0,
      historyId: "1",
    });
  });
  const tokenRefresh = new TokenRefreshService(repository, encryption, oauth);
  const service = new EmailAccountService(
    repository,
    oauth,
    encryption,
    new GmailProfileService(gmailClient),
    new GmailMessageService(gmailClient),
    new GmailTokenService(tokenRefresh),
    new MemoryInboundEmailProcessor(),
  );
  const account = await service.completeOAuth(
    { state: authorizationUrl.searchParams.get("state")!, code: "code" },
    authService(),
  );
  assert.equal(account.email, "person@gmail.com");
  assert.equal(account.status, "connected");
  assert.equal("oauthCredentialsCiphertext" in account, false);
  assert.deepEqual(gmailPaths, ["/gmail/v1/users/me/profile"]);
  await service.list(TENANT_ID);
  await service.get(TENANT_ID, account.id);
  assert.deepEqual(gmailPaths, ["/gmail/v1/users/me/profile"]);
  const stored = await repository.get(TENANT_ID, account.id);
  assert.ok(stored?.oauthCredentialsCiphertext);
  assert.equal(await repository.get("90000000-0000-4000-8000-000000000099", account.id), null);
  await assert.rejects(
    service.get("90000000-0000-4000-8000-000000000099", account.id),
    (error: unknown) => error instanceof HttpError && error.statusCode === 404,
  );
  await service.disconnect(TENANT_ID, account.id);
  assert.equal((await repository.get(TENANT_ID, account.id))?.status, "disconnected");
  assert.equal((await repository.get(TENANT_ID, account.id))?.oauthCredentialsCiphertext, null);
});

test("concurrent mailbox requests refresh an expired token once", async () => {
  const encryption = new CredentialEncryptionService({ key: KEY, keyVersion: KEY_VERSION });
  const repository = new MemoryEmailAccountRepository();
  const accountId = randomUUID();
  const credentials = encryption.encryptJson(
    { accessToken: "expired-access", refreshToken: "refresh-token", scope: GMAIL_SCOPE },
    `email-account:${TENANT_ID}:google-subject-1`,
  );
  repository.accounts.set(accountId, {
    id: accountId,
    tenantId: TENANT_ID,
    email: "person@gmail.com",
    displayName: "Person",
    provider: "gmail",
    googleAccountType: "consumer",
    status: "connected",
    externalAccountId: "google-subject-1",
    oauthCredentialsCiphertext: credentials.ciphertext,
    oauthCredentialKeyVersion: credentials.keyVersion,
    oauthTokenExpiresAt: new Date(Date.now() - 60_000),
    oauthRefreshLeaseId: null,
    oauthRefreshLeaseUntil: null,
    syncCursor: null,
    lastSyncedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  let providerRefreshCount = 0;
  const oauth = new GoogleOAuthService(
    new MemoryOAuthStateStore(),
    encryption,
    authService(),
    {
      configuration: {
        clientId: "client",
        clientSecret: "secret",
        redirectUri: "https://api.example.test/callback",
      },
      fetchImplementation: async () => {
        providerRefreshCount += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return jsonResponse({ access_token: "fresh-access", expires_in: 3600 });
      },
    },
  );
  const tokenService = new TokenRefreshService(repository, encryption, oauth, {
    delay: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  });

  const tokens = await Promise.all([
    tokenService.getAccessToken(TENANT_ID, accountId),
    tokenService.getAccessToken(TENANT_ID, accountId),
  ]);
  assert.deepEqual(tokens, ["fresh-access", "fresh-access"]);
  assert.equal(providerRefreshCount, 1);
  assert.equal(repository.refreshCount, 1);
});

test("confirmed invalid_grant clears credentials and requires reconnection", async () => {
  const encryption = new CredentialEncryptionService({ key: KEY, keyVersion: KEY_VERSION });
  const repository = new MemoryEmailAccountRepository();
  const accountId = randomUUID();
  const credentials = encryption.encryptJson(
    { accessToken: "expired-access", refreshToken: "revoked-refresh", scope: GMAIL_SCOPE },
    `email-account:${TENANT_ID}:google-subject-1`,
  );
  repository.accounts.set(accountId, {
    id: accountId,
    tenantId: TENANT_ID,
    email: "person@gmail.com",
    displayName: null,
    provider: "gmail",
    googleAccountType: "consumer",
    status: "connected",
    externalAccountId: "google-subject-1",
    oauthCredentialsCiphertext: credentials.ciphertext,
    oauthCredentialKeyVersion: credentials.keyVersion,
    oauthTokenExpiresAt: new Date(Date.now() - 60_000),
    oauthRefreshLeaseId: null,
    oauthRefreshLeaseUntil: null,
    syncCursor: null,
    lastSyncedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const oauth = new GoogleOAuthService(
    new MemoryOAuthStateStore(),
    encryption,
    authService(),
    {
      configuration: {
        clientId: "client",
        clientSecret: "secret",
        redirectUri: "https://api.example.test/callback",
      },
      fetchImplementation: async () => jsonResponse({ error: "invalid_grant" }, 400),
    },
  );
  const tokenService = new TokenRefreshService(repository, encryption, oauth, {
    delay: async () => {},
  });
  await assert.rejects(
    tokenService.getAccessToken(TENANT_ID, accountId),
    (error: unknown) => error instanceof HttpError && error.statusCode === 409,
  );
  const account = await repository.get(TENANT_ID, accountId);
  assert.equal(account?.status, "error");
  assert.equal(account?.oauthCredentialsCiphertext, null);
  assert.equal(account?.oauthRefreshLeaseId, null);
});

test("Gmail API 401 marks the account for reconnection and clears stored credentials", async () => {
  const encryption = new CredentialEncryptionService({ key: KEY, keyVersion: KEY_VERSION });
  const repository = new MemoryEmailAccountRepository();
  const accountId = randomUUID();
  const credentials = encryption.encryptJson(
    { accessToken: "revoked-access", refreshToken: "refresh-token", scope: GMAIL_SCOPE },
    `email-account:${TENANT_ID}:google-subject-1`,
  );
  repository.accounts.set(accountId, {
    id: accountId,
    tenantId: TENANT_ID,
    email: "person@gmail.com",
    displayName: null,
    provider: "gmail",
    googleAccountType: "consumer",
    status: "connected",
    externalAccountId: "google-subject-1",
    oauthCredentialsCiphertext: credentials.ciphertext,
    oauthCredentialKeyVersion: credentials.keyVersion,
    oauthTokenExpiresAt: new Date(Date.now() + 60 * 60_000),
    oauthRefreshLeaseId: null,
    oauthRefreshLeaseUntil: null,
    syncCursor: null,
    lastSyncedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const oauth = new GoogleOAuthService(
    new MemoryOAuthStateStore(),
    encryption,
    authService(),
    {
      configuration: {
        clientId: "client",
        clientSecret: "secret",
        redirectUri: "https://api.example.test/callback",
      },
      fetchImplementation: async () => jsonResponse({ error: "invalid_grant" }, 400),
    },
  );
  const gmailClient = new GmailClient(async () => new Response(null, { status: 401 }));
  const service = new EmailAccountService(
    repository,
    oauth,
    encryption,
    new GmailProfileService(gmailClient),
    new GmailMessageService(gmailClient),
    new GmailTokenService(new TokenRefreshService(repository, encryption, oauth)),
    new MemoryInboundEmailProcessor(),
  );
  await assert.rejects(
    service.sync(TENANT_ID, accountId),
    (error: unknown) => error instanceof HttpError && error.statusCode === 409,
  );
  assert.equal((await repository.get(TENANT_ID, accountId))?.status, "error");
  assert.equal((await repository.get(TENANT_ID, accountId))?.oauthCredentialsCiphertext, null);
});

test("Gmail 401 retries once with a refreshed token before marking reauthorization", async () => {
  const encryption = new CredentialEncryptionService({ key: KEY, keyVersion: KEY_VERSION });
  const repository = new MemoryEmailAccountRepository();
  const accountId = randomUUID();
  const credentials = encryption.encryptJson(
    { accessToken: "old-access", refreshToken: "refresh-token", scope: GMAIL_SCOPE },
    `email-account:${TENANT_ID}:google-subject-1`,
  );
  repository.accounts.set(accountId, {
    id: accountId,
    tenantId: TENANT_ID,
    email: "person@gmail.com",
    displayName: null,
    provider: "gmail",
    googleAccountType: "consumer",
    status: "connected",
    externalAccountId: "google-subject-1",
    oauthCredentialsCiphertext: credentials.ciphertext,
    oauthCredentialKeyVersion: credentials.keyVersion,
    oauthTokenExpiresAt: new Date(Date.now() + 60 * 60_000),
    oauthRefreshLeaseId: null,
    oauthRefreshLeaseUntil: null,
    syncCursor: null,
    lastSyncedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const oauth = new GoogleOAuthService(
    new MemoryOAuthStateStore(),
    encryption,
    authService(),
    {
      configuration: { clientId: "client", clientSecret: "secret" },
      fetchImplementation: async () =>
        jsonResponse({ access_token: "new-access", expires_in: 3600 }),
    },
  );
  let gmailCalls = 0;
  const gmailClient = new GmailClient(async (_input, init) => {
    gmailCalls += 1;
    if (new Headers(init?.headers).get("authorization") === "Bearer old-access") {
      return new Response(null, { status: 401 });
    }
    if (gmailCalls === 2) {
      return jsonResponse({
        emailAddress: "person@gmail.com",
        messagesTotal: 0,
        threadsTotal: 0,
      });
    }
    return jsonResponse({ messages: [], resultSizeEstimate: 0 });
  });
  const service = new EmailAccountService(
    repository,
    oauth,
    encryption,
    new GmailProfileService(gmailClient),
    new GmailMessageService(gmailClient),
    new GmailTokenService(new TokenRefreshService(repository, encryption, oauth)),
    new MemoryInboundEmailProcessor(),
  );

  const result = await service.sync(TENANT_ID, accountId);
  assert.equal(result.messagesProcessed, 0);
  assert.equal(repository.refreshCount, 1);
  const updated = await repository.get(TENANT_ID, accountId);
  assert.equal(updated?.status, "connected");
  assert.equal(
    encryption.decryptJson<{ accessToken: string }>(
      updated!.oauthCredentialsCiphertext!,
      updated!.oauthCredentialKeyVersion!,
      `email-account:${TENANT_ID}:google-subject-1`,
    ).accessToken,
    "new-access",
  );
});

test("Gmail API rate limits are surfaced without exposing provider response details", async () => {
  const client = new GmailClient(async () =>
    new Response("sensitive provider body", { status: 429 }),
  );
  await assert.rejects(
    client.getProfile("never-logged-token"),
    (error: unknown) =>
      error instanceof HttpError &&
      error.statusCode === 429 &&
      !error.message.includes("sensitive provider body"),
  );
});

test("malformed Gmail pages are rejected instead of silently dropping message references", async () => {
  const client = new GmailClient(async () =>
    jsonResponse({ messages: [{ id: "missing-thread-id" }] }),
  );
  await assert.rejects(
    client.listMessages("access-token"),
    (error: unknown) => error instanceof HttpError && error.statusCode === 502,
  );
});

test("request logging omits OAuth callback query parameters", async () => {
  assert.equal(
    requestUrlForLogging("/api/email-accounts/google/callback?code=secret&state=secret"),
    "/api/email-accounts/google/callback",
  );
});

test("app creation and idle scheduled workers do not fetch Gmail messages", async (t) => {
  const list = t.mock.method(GmailClient.prototype, "listMessages");
  const get = t.mock.method(GmailClient.prototype, "getMessage");
  const thread = t.mock.method(GmailClient.prototype, "getThread");
  const { createApp } = await import("../src/app.ts");
  const { FollowUpWorker } = await import("../src/modules/follow-ups/follow-up.worker.ts");
  const { RulesExecutionWorker } = await import("../src/modules/rules/rules.execution.worker.ts");
  const { RulesExecutionService } = await import("../src/modules/rules/rules.execution.service.ts");

  createApp();
  const followUps = new FollowUpWorker({
    async sweepInvalidPending() { return 0; },
    async syncApprovals() { return 0; },
    async claimDraftJob() { return null; },
    async claimSendJob() { return null; },
  } as never, {} as never, {} as never, {} as never);
  const rules = new RulesExecutionWorker(
    new RulesExecutionService({ async claimNextEvent() { return null; } } as never),
  );
  followUps.start();
  rules.start();
  await Promise.all([followUps.stop(), rules.stop()]);
  assert.equal(list.mock.callCount(), 0);
  assert.equal(get.mock.callCount(), 0);
  assert.equal(thread.mock.callCount(), 0);
});

type SelectedFixtureOptions = {
  pages: { id: string; threadId: string }[][];
  failThreads?: string[];
  duplicateIds?: string[];
  timestamps?: Record<string, string>;
  workflow?: boolean;
};

async function createSelectedSyncFixture(options: SelectedFixtureOptions) {
  const repository = new MemoryEmailAccountRepository();
  const accountId = randomUUID();
  repository.accounts.set(accountId, {
    id: accountId,
    tenantId: TENANT_ID,
    email: "person@gmail.com",
    displayName: null,
    provider: "gmail",
    googleAccountType: "consumer",
    status: "connected",
    externalAccountId: "google-subject-1",
    oauthCredentialsCiphertext: null,
    oauthCredentialKeyVersion: null,
    oauthTokenExpiresAt: null,
    oauthRefreshLeaseId: null,
    oauthRefreshLeaseUntil: null,
    syncCursor: "keep-cursor",
    lastSyncedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const listCalls: { query?: string; maxResults?: number; pageToken?: string }[] = [];
  const processed: string[] = [];
  const fetchedIds: string[] = [];
  const scheduled: string[] = [];
  const saved: unknown[][] = [];
  repository.saveSyncTimestamp = async (...args: unknown[]) => {
    saved.push(args);
    return true;
  };
  const messageService = {
    async listMessages(_token: string, listOptions: { query?: string; maxResults?: number; pageToken?: string }) {
      listCalls.push(listOptions);
      const index = listOptions.pageToken ? Number(listOptions.pageToken) : 0;
      const messages = (options.pages[index] ?? []).slice(0, listOptions.maxResults);
      return {
        messages,
        nextPageToken: index + 1 < options.pages.length ? String(index + 1) : null,
        resultSizeEstimate: messages.length,
      };
    },
    async getMessage(_token: string, id: string) {
      fetchedIds.push(id);
      const message = options.pages.flat().find((item) => item.id === id);
      assert.ok(message);
      if (options.failThreads?.includes(message.threadId)) throw new HttpError(503, "down");
      return {
        ...message,
        internalDate: options.timestamps?.[id] ?? "1700000000000",
        payload: { headers: [{ name: "From", value: "lead@example.com" }, { name: "To", value: "person@gmail.com" }] },
      };
    },
  };
  const processor: InboundEmailProcessor = {
    async processThread(_context, messages) {
      const ids = (messages as { providerMessageId: string }[]).map((message) => message.providerMessageId);
      const duplicates = ids.filter((id) => options.duplicateIds?.includes(id)).length;
      processed.push(...ids);
      return {
        createdCount: ids.length - duplicates,
        duplicateCount: duplicates,
        conversationId: null,
        newLatestInboundMessageId: ids.find((id) => !options.duplicateIds?.includes(id)) ?? null,
      };
    },
  };
  const service = new EmailAccountService(
    repository,
    {} as never,
    {} as never,
    { getProfile: async () => ({ emailAddress: "person@gmail.com" }) } as never,
    messageService as never,
    { getAccessToken: async () => "token" } as never,
    processor,
    options.workflow ? {
      schedule(_actor, messageId) { scheduled.push(messageId); },
      async lastFailure() { return null; },
    } : undefined,
  );
  return { service, accountId, listCalls, processed, fetchedIds, saved, scheduled };
}

test("mailbox reads do not import or schedule AI; manual sync schedules only new messages", async () => {
  const fixture = await createSelectedSyncFixture({
    pages: [[{ id: "new", threadId: "new-thread" }, { id: "duplicate", threadId: "old-thread" }]],
    duplicateIds: ["duplicate"],
    workflow: true,
  });
  await fixture.service.list(TENANT_ID);
  await fixture.service.get(TENANT_ID, fixture.accountId);
  assert.deepEqual([fixture.listCalls, fixture.fetchedIds, fixture.processed, fixture.scheduled], [[], [], [], []]);

  const result = await fixture.service.sync(TENANT_ID, fixture.accountId, {
    actor: { actorType: "user", tenantId: TENANT_ID, membershipId: randomUUID(), userId: USER_ID },
    permissions: ["ai:intelligence:run", "ai:replies:create", "ai:replies:submit"],
  }, { mode: "latest", limit: 5 });
  assert.equal(result.imported, 1);
  assert.equal(result.skipped, 1);
  assert.deepEqual(fixture.fetchedIds, ["new", "duplicate"]);
  assert.deepEqual(fixture.scheduled, ["new"]);
});

test("latest mode pages newest first, stops at the limit, and imports only selected messages", async () => {
  const fixture = await createSelectedSyncFixture({
    pages: [
      [{ id: "m1", threadId: "t1" }, { id: "m2", threadId: "t2" }],
      [{ id: "m3", threadId: "t3" }, { id: "m4", threadId: "t4" }],
    ],
  });
  const result = await fixture.service.sync(TENANT_ID, fixture.accountId, undefined, { mode: "latest", limit: 3 });
  assert.deepEqual(fixture.processed, ["m1", "m2", "m3"]);
  assert.deepEqual(fixture.fetchedIds, ["m1", "m2", "m3"]);
  assert.equal(fixture.listCalls.length, 2);
  assert.equal(fixture.listCalls[0]?.query, "in:inbox");
  assert.deepEqual(
    { fetched: result.fetched, imported: result.imported, skipped: result.skipped, failed: result.failed },
    { fetched: 3, imported: 3, skipped: 0, failed: 0 },
  );
  assert.equal(fixture.saved.length, 1);
  assert.ok(fixture.saved[0]?.[2] instanceof Date);
});

test("date range mode builds an inclusive UTC inbox query and filters message timestamps", async () => {
  const fixture = await createSelectedSyncFixture({
    pages: [[
      { id: "inside", threadId: "t1" },
      { id: "outside", threadId: "t1" },
    ]],
    timestamps: {
      inside: String(Date.UTC(2026, 0, 2, 23, 59, 59, 999)),
      outside: String(Date.UTC(2026, 0, 3)),
    },
  });
  const result = await fixture.service.sync(TENANT_ID, fixture.accountId, undefined, {
    mode: "dateRange",
    from: "2026-01-01",
    to: "2026-01-02",
  });
  assert.equal(
    fixture.listCalls[0]?.query,
    `in:inbox after:${Date.UTC(2026, 0, 1) / 1000 - 1} before:${Date.UTC(2026, 0, 3) / 1000}`,
  );
  assert.deepEqual(fixture.processed, ["inside"]);
  assert.deepEqual([result.fetched, result.imported, result.skipped, result.failed], [2, 1, 1, 0]);
  assert.equal(result.messagesProcessed, 1);
});

test("sync reports duplicates as skipped and empty inboxes without failure", async () => {
  const duplicate = await createSelectedSyncFixture({
    pages: [[{ id: "m1", threadId: "t1" }, { id: "m2", threadId: "t2" }]],
    duplicateIds: ["m1"],
  });
  const result = await duplicate.service.sync(TENANT_ID, duplicate.accountId, undefined, { mode: "latest", limit: 5 });
  assert.equal(result.imported, 1);
  assert.equal(result.skipped, 1);

  const empty = await createSelectedSyncFixture({ pages: [[]] });
  const emptyResult = await empty.service.sync(TENANT_ID, empty.accountId, undefined, { mode: "latest", limit: 5 });
  assert.equal(emptyResult.fetched, 0);
  assert.equal(emptyResult.failed, 0);
});

test("partial failures are counted and do not advance lastSyncedAt", async () => {
  const fixture = await createSelectedSyncFixture({
    pages: [[{ id: "m1", threadId: "t1" }, { id: "m2", threadId: "t2" }]],
    failThreads: ["t2"],
  });
  const result = await fixture.service.sync(TENANT_ID, fixture.accountId, undefined, { mode: "latest", limit: 5 });
  assert.equal(result.imported, 1);
  assert.equal(result.failed, 1);
  assert.equal(fixture.saved.length, 0);
});

test("sync option validation rejects bad dates and limits", async () => {
  const { gmailSyncOptionsSchema } = await import("../src/modules/email-accounts/email-account.validation.ts");
  const bad: unknown[] = [
    { mode: "latest", limit: 101 },
    { mode: "latest", limit: 0 },
    { mode: "latest", limit: 2.5 },
    { mode: "dateRange", from: "2026-02-02", to: "2026-02-01" },
    { mode: "dateRange", from: "2026-02-30", to: "2026-03-01" },
    { mode: "dateRange", from: "not-a-date", to: "2026-03-01" },
    { mode: "dateRange", from: "9999-99-99", to: "2026-03-01" },
    { mode: "dateRange", from: "2026-02-01" },
    { mode: "other" },
  ];
  for (const input of bad) assert.equal(gmailSyncOptionsSchema.safeParse(input).success, false);
  assert.equal(gmailSyncOptionsSchema.safeParse({ mode: "latest", limit: 100 }).success, true);
  assert.equal(
    gmailSyncOptionsSchema.safeParse({ mode: "dateRange", from: "2026-02-01", to: "2026-02-01" }).success,
    true,
  );
});
