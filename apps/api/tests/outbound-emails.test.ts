import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";
import { HttpError } from "../src/errors/http-error.ts";
import type {
  OutboundActor,
  OutboundEmailCandidate,
  OutboundFailureKind,
  OutboundRepository,
} from "../src/modules/outbound-emails/outbound-email.types.ts";

process.env.NODE_ENV ??= "test";
process.env.LOG_LEVEL ??= "silent";
process.env.DATABASE_URL ??= "postgresql://test:test@localhost/test";
process.env.DIRECT_URL ??= "postgresql://test:test@localhost/test";
process.env.JWT_ACCESS_SECRET ??= randomBytes(32).toString("base64url");
process.env.BCRYPT_ROUNDS ??= "10";

const TENANT_ID = "90000000-0000-4000-8000-000000000001";
const MESSAGE_ID = "90000000-0000-4000-8000-000000000010";
const CONVERSATION_ID = "90000000-0000-4000-8000-000000000011";
const DRAFT_ID = "90000000-0000-4000-8000-000000000012";
const ACCOUNT_ID = "90000000-0000-4000-8000-000000000013";
const SOURCE_ID = "90000000-0000-4000-8000-000000000014";
const SOURCE_PROVIDER_ID = "gmail-source-1";
const THREAD_ID = "gmail-thread-1";
const SUBJECT = "Re: Welcome";
const BODY = "Thanks for reaching out.\nI will follow up soon.";
const DRAFT_HASH = createHash("sha256")
  .update(JSON.stringify([SUBJECT, BODY]), "utf8")
  .digest("hex");

let GmailClient: typeof import("../src/modules/email-accounts/gmail/gmail.client.ts").GmailClient;
let GoogleSendScopeRequiredError: typeof import("../src/modules/email-accounts/gmail/gmail.client.ts").GoogleSendScopeRequiredError;
let OutboundEmailService: typeof import("../src/modules/outbound-emails/outbound-email.service.ts").OutboundEmailService;
let buildReplyMime: typeof import("../src/modules/outbound-emails/outbound-email.mime.ts").buildReplyMime;
let outboundRfcMessageId: typeof import("../src/modules/outbound-emails/outbound-email.mime.ts").outboundRfcMessageId;

const loaded = Promise.all([
  import("../src/modules/email-accounts/gmail/gmail.client.ts"),
  import("../src/modules/outbound-emails/outbound-email.service.ts"),
  import("../src/modules/outbound-emails/outbound-email.mime.ts"),
]).then(([gmail, service, mime]) => {
  GmailClient = gmail.GmailClient;
  GoogleSendScopeRequiredError = gmail.GoogleSendScopeRequiredError;
  OutboundEmailService = service.OutboundEmailService;
  buildReplyMime = mime.buildReplyMime;
  outboundRfcMessageId = mime.outboundRfcMessageId;
});

function candidate() {
  return {
    id: MESSAGE_ID,
    tenantId: TENANT_ID,
    conversationId: CONVERSATION_ID,
    emailMessageId: "90000000-0000-4000-8000-000000000015",
    draftVersionId: DRAFT_ID,
    emailAccountId: ACCOUNT_ID,
    recipientEmailNormalized: "person@example.com",
    status: "approved" as const,
    providerMessageId: null,
    submittedAt: null,
    retryCount: 0,
    nextRetryAt: null,
    blockedReason: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    emailAccount: {
      emailNormalized: "team@gmail.com",
      provider: "gmail",
      status: "connected",
    },
    draftVersion: {
      sourceMessageId: SOURCE_ID,
      subject: SUBJECT,
      bodyText: BODY,
      draftHash: DRAFT_HASH,
    },
    emailMessage: {
      id: "90000000-0000-4000-8000-000000000015",
      emailAccountId: ACCOUNT_ID,
      direction: "outbound",
      fromEmailNormalized: "team@gmail.com",
      toEmailNormalized: "person@example.com",
      subject: SUBJECT,
      bodyText: BODY,
      providerThreadId: null,
      status: "draft",
    },
    sourceMessage: {
      id: SOURCE_ID,
      emailAccountId: ACCOUNT_ID,
      fromEmailNormalized: "person@example.com",
      direction: "inbound",
      status: "received",
      providerMessageId: SOURCE_PROVIDER_ID,
      providerThreadId: THREAD_ID,
    },
    approvalRequest: {
      status: "approved",
      action: "approve",
      approvedDraftHash: DRAFT_HASH,
      expiresAt: null,
    },
    conversation: {
      emailAccountId: ACCOUNT_ID,
      status: "open",
      humanTakeover: false,
      providerThreadId: THREAD_ID,
      activeTakeover: false,
    },
  };
}

class MemoryOutboundRepository implements OutboundRepository {
  message: OutboundEmailCandidate = candidate();
  claims = 0;
  failures: Array<{ kind: string; safeCode: string; providerResponseCode?: string }> = [];
  lastProviderResponseCode: string | null = null;

  async getForSend(tenantId: string, messageId: string) {
    return tenantId === TENANT_ID && messageId === MESSAGE_ID ? this.message : null;
  }

  async getSummary(tenantId: string, messageId: string) {
    if (tenantId !== TENANT_ID || messageId !== MESSAGE_ID) return null;
    return {
      id: this.message.id,
      conversationId: this.message.conversationId,
      emailAccountId: this.message.emailAccountId,
      recipientEmail: this.message.recipientEmailNormalized,
      status: this.message.status,
      providerMessageId: this.message.providerMessageId,
      lastProviderResponseCode: this.lastProviderResponseCode,
      submittedAt: this.message.submittedAt?.toISOString() ?? null,
      retryCount: this.message.retryCount,
      nextRetryAt: this.message.nextRetryAt?.toISOString() ?? null,
      blockedReason: this.message.blockedReason,
      subject: this.message.draftVersion.subject,
      createdAt: this.message.createdAt.toISOString(),
      updatedAt: this.message.updatedAt.toISOString(),
    };
  }

  async list() {
    return { messages: [], total: 0 };
  }

  async claim(_actor: OutboundActor, messageId: string, now: Date, mode: "send" | "retry") {
    if (messageId !== MESSAGE_ID) return { kind: "notFound" as const };
    if (this.message.status === "provider_submitted") {
      return { kind: "alreadySubmitted" as const, message: this.message };
    }
    if (this.message.status === "sending" || this.message.status === "submission_unknown") {
      return { kind: "conflict" as const, reason: "Reconcile before retrying." };
    }
    if (mode === "send" && this.message.status !== "approved") {
      return { kind: "conflict" as const, reason: "Not approved." };
    }
    if (mode === "retry" && this.message.status !== "retry_pending") {
      return { kind: "conflict" as const, reason: "Not retryable." };
    }
    if (mode === "retry" && this.message.nextRetryAt && this.message.nextRetryAt > now) {
      return { kind: "conflict" as const, reason: "Retry delay has not elapsed." };
    }
    this.claims += 1;
    this.message = {
      ...this.message,
      status: "sending",
      updatedAt: now,
      retryCount: this.message.retryCount + (mode === "retry" ? 1 : 0),
    };
    return { kind: "claimed" as const, message: this.message };
  }

  async markSubmitted(
    _actor: OutboundActor,
    messageId: string,
    provider: { messageId: string; threadId: string },
    now: Date,
  ) {
    assert.equal(messageId, MESSAGE_ID);
    this.message = {
      ...this.message,
      status: "provider_submitted",
      providerMessageId: provider.messageId,
      submittedAt: now,
      updatedAt: now,
    };
    this.lastProviderResponseCode = "200";
  }

  async markFailure(
    _actor: OutboundActor,
    messageId: string,
    failure: {
      kind: OutboundFailureKind;
      safeCode: string;
      retryAt?: Date;
      providerResponseCode?: string;
    },
    now: Date,
  ) {
    assert.equal(messageId, MESSAGE_ID);
    this.failures.push({
      kind: failure.kind,
      safeCode: failure.safeCode,
      ...(failure.providerResponseCode
        ? { providerResponseCode: failure.providerResponseCode }
        : {}),
    });
    this.lastProviderResponseCode = failure.providerResponseCode ?? null;
    this.message = {
      ...this.message,
      status:
        failure.kind === "scope_required"
          ? "approved"
          : failure.kind,
      blockedReason: failure.safeCode,
      nextRetryAt: failure.kind === "retry_pending" ? failure.retryAt ?? now : null,
      updatedAt: now,
    };
  }

  async beginReconciliation(
    _actor: OutboundActor,
    messageId: string,
    now: Date,
    _staleBefore: Date,
  ) {
    if (messageId !== MESSAGE_ID) return { kind: "notFound" as const };
    if (this.message.status === "provider_submitted") {
      return { kind: "alreadySubmitted" as const, message: this.message };
    }
    if (
      this.message.status !== "submission_unknown" &&
      !(this.message.status === "sending" && this.message.updatedAt < now)
    ) {
      return { kind: "conflict" as const, reason: "Not uncertain." };
    }
    this.message = { ...this.message, status: "submission_unknown" };
    return { kind: "claimed" as const, message: this.message };
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createGmailFetch(options: {
  sendStatus?: number;
  reconcileFound?: boolean;
  sentMessageId?: string;
} = {}): { fetcher: typeof fetch; sends: () => number } {
  let sendCount = 0;
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/profile")) {
      return jsonResponse({
        emailAddress: "team@gmail.com",
        messagesTotal: 1,
        threadsTotal: 1,
      });
    }
    if (url.pathname.endsWith("/messages/send")) {
      sendCount += 1;
      if (options.sendStatus && options.sendStatus >= 400) {
        return new Response(
          JSON.stringify({ error: "provider internals stay private" }),
          {
            status: options.sendStatus,
            headers: {
              "content-type": "application/json",
              ...(options.sendStatus === 429 ? { "retry-after": "120" } : {}),
            },
          },
        );
      }
      const request = JSON.parse(String(init?.body)) as {
        raw: string;
        threadId: string;
      };
      assert.equal(request.threadId, THREAD_ID);
      const decoded = Buffer.from(request.raw, "base64url").toString("utf8");
      assert.match(decoded, /Content-Type: text\/plain; charset=UTF-8/);
      assert.match(decoded, /In-Reply-To: <original@example\.com>/);
      return jsonResponse({ id: "gmail-sent-1", threadId: THREAD_ID });
    }
    if (url.pathname.endsWith(`/messages/${SOURCE_PROVIDER_ID}`)) {
      return jsonResponse({
        id: SOURCE_PROVIDER_ID,
        threadId: THREAD_ID,
        payload: {
          headers: [
            { name: "Message-ID", value: "<original@example.com>" },
            { name: "References", value: "<older@example.com>" },
          ],
        },
      });
    }
    if (url.pathname.endsWith("/messages") && url.searchParams.has("q")) {
      return jsonResponse({
        messages: options.reconcileFound
          ? [{ id: "gmail-sent-1", threadId: THREAD_ID }]
          : [],
      });
    }
    if (url.pathname.endsWith("/messages/gmail-sent-1")) {
      return jsonResponse({
        id: "gmail-sent-1",
        threadId: THREAD_ID,
        payload: {
          headers: [
            {
              name: "Message-ID",
              value:
                options.sentMessageId ??
                `<outbound.${MESSAGE_ID}@gmail.com>`,
            },
          ],
        },
      });
    }
    throw new Error(`Unexpected mocked Gmail request: ${url.pathname}`);
  };
  return { fetcher, sends: () => sendCount };
}

const actor = {
  tenantId: TENANT_ID,
  membershipId: "90000000-0000-4000-8000-000000000020",
  userId: "90000000-0000-4000-8000-000000000021",
};

test("reply MIME is plain text, threaded, and encoded without header injection", async () => {
  await loaded;
  const raw = buildReplyMime({
    from: "team@gmail.com",
    to: "person@example.com",
    subject: "Re: Résumé details",
    bodyText: "<script>is text, not executable</script>",
    rfcMessageId: outboundRfcMessageId(MESSAGE_ID, "team@gmail.com"),
    replyHeaders: {
      messageId: "<original@example.com>",
      references: "<older@example.com>",
    },
  });
  const mime = Buffer.from(raw, "base64url").toString("utf8");
  assert.match(mime, /Content-Type: text\/plain; charset=UTF-8/);
  assert.match(mime, /Subject: =\?UTF-8\?B\?/);
  assert.match(mime, /References: <older@example.com> <original@example.com>/);
  assert.doesNotMatch(mime, /Subject:.*\r\nBcc:/);
  const encodedBody = mime.split("\r\n\r\n")[1]?.trim().replace(/\r\n/g, "");
  assert.equal(
    Buffer.from(encodedBody ?? "", "base64").toString("utf8"),
    "<script>is text, not executable</script>",
  );
  assert.throws(
    () =>
      buildReplyMime({
        from: "team@gmail.com",
        to: "person@example.com",
        subject: "Hi\r\nBcc: victim@example.com",
        bodyText: "safe",
        rfcMessageId: outboundRfcMessageId(MESSAGE_ID, "team@gmail.com"),
        replyHeaders: { messageId: "<original@example.com>" },
      }),
    HttpError,
  );
});

test("missing Gmail send scope prevents any provider send and asks for re-consent", async () => {
  await loaded;
  const repository = new MemoryOutboundRepository();
  const gmail = new GmailClient(async () => {
    throw new Error("Gmail should not be called without the send scope.");
  });
  const service = new OutboundEmailService(
    repository,
    gmail,
    {
      async getAccessTokenWithScopes() {
        return {
          accessToken: "test-access-token",
          scope: "https://www.googleapis.com/auth/gmail.readonly",
        };
      },
    },
  );

  await assert.rejects(
    service.send(actor, MESSAGE_ID),
    (error: unknown) =>
      error instanceof GoogleSendScopeRequiredError &&
      error.message.includes("Reconnect"),
  );
  assert.equal(repository.claims, 0);
});

test("Gmail insufficient-scope errors are translated to a safe re-consent error", async () => {
  await loaded;
  const gmail = new GmailClient(async () =>
    jsonResponse(
      { error: { errors: [{ reason: "insufficientPermissions" }] } },
      403,
    ),
  );
  await assert.rejects(
    gmail.sendMessage("test-access-token", "raw-message", THREAD_ID),
    (error: unknown) =>
      error instanceof GoogleSendScopeRequiredError &&
      !error.message.includes("insufficientPermissions"),
  );
});

test("Gmail rate limits honor Retry-After and do not retry before the delay", async () => {
  await loaded;
  const repository = new MemoryOutboundRepository();
  const mock = createGmailFetch({ sendStatus: 429 });
  const now = new Date("2026-03-01T12:00:00.000Z");
  const service = new OutboundEmailService(
    repository,
    new GmailClient(mock.fetcher),
    {
      async getAccessTokenWithScopes() {
        return {
          accessToken: "test-access-token",
          scope: [
            "https://www.googleapis.com/auth/gmail.readonly",
            "https://www.googleapis.com/auth/gmail.send",
          ].join(" "),
        };
      },
    },
    () => now,
  );

  await assert.rejects(
    service.send(actor, MESSAGE_ID),
    (error: unknown) => error instanceof HttpError && error.statusCode === 429,
  );
  assert.equal(repository.message.status, "retry_pending");
  assert.equal(repository.lastProviderResponseCode, "429");
  assert.equal(
    repository.message.nextRetryAt?.toISOString(),
    "2026-03-01T12:02:00.000Z",
  );
  await assert.rejects(
    service.send(actor, MESSAGE_ID, "retry"),
    (error: unknown) => error instanceof HttpError && error.statusCode === 409,
  );
  assert.equal(mock.sends(), 1);
});

test("ambiguous Gmail failure is persisted as unknown and cannot be retried blindly", async () => {
  await loaded;
  const repository = new MemoryOutboundRepository();
  const mock = createGmailFetch({ sendStatus: 500 });
  const service = new OutboundEmailService(
    repository,
    new GmailClient(mock.fetcher),
    {
      async getAccessTokenWithScopes() {
        return {
          accessToken: "test-access-token",
          scope: [
            "https://www.googleapis.com/auth/gmail.readonly",
            "https://www.googleapis.com/auth/gmail.send",
          ].join(" "),
        };
      },
    },
  );

  await assert.rejects(
    service.send(actor, MESSAGE_ID),
    (error: unknown) =>
      error instanceof HttpError &&
      error.statusCode === 503 &&
      error.message.includes("outcome is uncertain"),
  );
  assert.equal(repository.message.status, "submission_unknown");
  assert.deepEqual(repository.failures, [
    {
      kind: "submission_unknown",
      safeCode: "gmail_provider_error",
      providerResponseCode: "500",
    },
  ]);
  await assert.rejects(
    service.send(actor, MESSAGE_ID, "retry"),
    (error: unknown) => error instanceof HttpError && error.statusCode === 409,
  );
  assert.equal(mock.sends(), 1);
});

test("successful Gmail submission is idempotent and can reconcile after an ambiguous response", async () => {
  await loaded;
  const repository = new MemoryOutboundRepository();
  const mock = createGmailFetch();
  const service = new OutboundEmailService(
    repository,
    new GmailClient(mock.fetcher),
    {
      async getAccessTokenWithScopes() {
        return {
          accessToken: "test-access-token",
          scope: [
            "https://www.googleapis.com/auth/gmail.readonly",
            "https://www.googleapis.com/auth/gmail.send",
          ].join(" "),
        };
      },
    },
  );

  const first = await service.send(actor, MESSAGE_ID);
  const second = await service.send(actor, MESSAGE_ID);
  assert.equal(first.message.status, "provider_submitted");
  assert.equal(first.message.lastProviderResponseCode, "200");
  assert.equal(first.alreadySubmitted, false);
  assert.equal(second.alreadySubmitted, true);
  assert.equal(mock.sends(), 1);

  const unknownRepository = new MemoryOutboundRepository();
  const unknownMock = createGmailFetch({ sendStatus: 500, reconcileFound: true });
  const unknownService = new OutboundEmailService(
    unknownRepository,
    new GmailClient(unknownMock.fetcher),
    {
      async getAccessTokenWithScopes() {
        return {
          accessToken: "test-access-token",
          scope: [
            "https://www.googleapis.com/auth/gmail.readonly",
            "https://www.googleapis.com/auth/gmail.send",
          ].join(" "),
        };
      },
    },
  );
  await assert.rejects(unknownService.send(actor, MESSAGE_ID));
  const reconciliation = await unknownService.reconcile(actor, MESSAGE_ID);
  assert.equal(reconciliation.reconciled, true);
  assert.equal(reconciliation.message.status, "provider_submitted");
});

test("a persistence error after Gmail acceptance remains uncertain and cannot be resent", async () => {
  await loaded;
  const repository = new MemoryOutboundRepository();
  repository.markSubmitted = async () => { throw new HttpError(409, "database state changed"); };
  const mock = createGmailFetch();
  const service = new OutboundEmailService(repository, new GmailClient(mock.fetcher), {
    async getAccessTokenWithScopes() {
      return {
        accessToken: "test-access-token",
        scope: "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send",
      };
    },
  });
  await assert.rejects(service.send(actor, MESSAGE_ID), (error: unknown) =>
    error instanceof HttpError && error.statusCode === 503 && error.message.includes("reconcile"));
  assert.equal(repository.message.status, "submission_unknown");
  assert.equal(repository.failures[0]?.safeCode, "gmail_submission_persistence_unknown");
  await assert.rejects(service.send(actor, MESSAGE_ID, "retry"));
  assert.equal(mock.sends(), 1);
});

test("concurrent send requests claim one outbound message once", async () => {
  await loaded;
  const repository = new MemoryOutboundRepository();
  const mock = createGmailFetch();
  const service = new OutboundEmailService(
    repository,
    new GmailClient(mock.fetcher),
    {
      async getAccessTokenWithScopes() {
        return {
          accessToken: "test-access-token",
          scope: [
            "https://www.googleapis.com/auth/gmail.readonly",
            "https://www.googleapis.com/auth/gmail.send",
          ].join(" "),
        };
      },
    },
  );

  const results = await Promise.allSettled([
    service.send(actor, MESSAGE_ID),
    service.send(actor, MESSAGE_ID),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(repository.claims, 1);
  assert.equal(mock.sends(), 1);
});

test("daily send gate uses account-scoped Kolkata days and reserves in-flight submissions", async () => {
  const { PrismaOutboundEmailRepository } = await import(
    "../src/modules/outbound-emails/outbound-email.repository.ts"
  );
  const original = candidate();
  const row = {
    ...original,
    draftVersion: { ...original.draftVersion, sourceMessage: original.sourceMessage },
    conversation: { ...original.conversation, humanTakeovers: [] },
  };
  let count = 9;
  let countWhere: unknown;
  let lockKey: unknown;
  let blockedReason: string | null = null;
  const transaction = {
    $queryRaw: async (strings: TemplateStringsArray) => {
      const sql = strings.join("?");
      if (sql.includes('"Membership"')) {
        return [{ roleTenantId: TENANT_ID, systemRole: false, permissions: ["outbound:send"] }];
      }
      if (sql.includes('"SystemControl"')) return [{ state: "running", sendingPaused: false }];
      return [{ id: MESSAGE_ID }];
    },
    $executeRaw: async (_strings: TemplateStringsArray, value: unknown) => { lockKey = value; return 1 },
    outboundMessage: {
      findFirst: async () => row,
      count: async (input: { where: unknown }) => { countWhere = input.where; return count },
      update: async (input: { data: { status?: "sending"; blockedReason?: string | null } }) => {
        if (input.data.status) row.status = input.data.status as "approved";
        if (input.data.blockedReason) blockedReason = input.data.blockedReason;
      },
    },
    emailMessage: { findFirst: async () => ({ id: SOURCE_ID }) },
    aiExecution: { findFirst: async () => ({ pipelineEvents: [{ metadata: { result: { intent: "faq", escalationRequired: false } } }] }) },
    intentRule: { findUnique: async () => null },
    suppressionEntry: { findFirst: async () => null },
    suppressionCheck: { create: async () => ({}) },
    followUp: { findFirst: async () => null },
    auditLog: { create: async () => ({}) },
  };
  const prisma = {
    $transaction: async (operation: (value: typeof transaction) => Promise<unknown>) => operation(transaction),
  };
  const repository = new PrismaOutboundEmailRepository(prisma as never);
  const actor = { tenantId: TENANT_ID, membershipId: ACCOUNT_ID, userId: ACCOUNT_ID };
  const now = new Date("2026-01-02T18:29:59.000Z");
  assert.equal((await repository.claim(actor, MESSAGE_ID, now, "send")).kind, "claimed");
  assert.equal(lockKey, `outbound-daily:${TENANT_ID}:${ACCOUNT_ID}`);
  assert.deepEqual(countWhere, {
    tenantId: TENANT_ID,
    emailAccountId: ACCOUNT_ID,
    OR: [
      { status: { in: ["provider_submitted", "delivered"] }, submittedAt: {
        gte: new Date("2026-01-01T18:30:00.000Z"),
        lt: new Date("2026-01-02T18:30:00.000Z"),
      } },
      { status: { in: ["sending", "submission_unknown"] } },
    ],
  });
  row.status = "approved";
  count = 10;
  const result = await repository.claim(actor, MESSAGE_ID, new Date("2026-01-02T18:30:00.000Z"), "send");
  assert.equal(result.kind, "blocked");
  assert.equal(blockedReason, "daily_send_limit");
  const where = countWhere as { OR: Array<{ submittedAt?: { gte: Date } }> };
  assert.equal(where.OR[0]?.submittedAt?.gte.toISOString(), "2026-01-02T18:30:00.000Z");
});

