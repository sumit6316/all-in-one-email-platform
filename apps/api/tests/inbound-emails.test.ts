import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { HttpError } from "../src/errors/http-error.ts";
import { extractEmailAddresses } from "../src/modules/inbound-emails/email-parser.service.ts";
import { normalizeEmailMessage } from "../src/modules/inbound-emails/email-normalizer.service.ts";
import { participantEmailsForLead } from "../src/modules/inbound-emails/conversation-matcher.service.ts";
import { InboundEmailService } from "../src/modules/inbound-emails/inbound-email.service.ts";
import type {
  InboundEmailRepository,
  InboundThreadResult,
  NormalizedEmailInput,
  TrustedEmailAccountContext,
} from "../src/modules/inbound-emails/inbound-email.types.ts";

const TENANT_A = "91000000-0000-4000-8000-000000000001";
const TENANT_B = "91000000-0000-4000-8000-000000000002";
const ACCOUNT_A = "91000000-0000-4000-8000-000000000003";
const ACCOUNT_B = "91000000-0000-4000-8000-000000000004";

function message(
  overrides: Partial<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    providerMessageId: "provider-message-1",
    providerThreadId: "provider-thread-1",
    from: "Alice <ALICE@example.com>",
    to: ["Mailbox <support@example.com>"],
    cc: [],
    subject: "  Hello   team \n ",
    bodyText: "Plain text <script>not executable</script>",
    receivedAt: "2026-03-01T12:00:00.000Z",
    providerMetadata: {
      historyId: "history-1",
      labelIds: ["INBOX"],
      accessToken: "must-not-be-persisted",
    },
    ...overrides,
  };
}

class MemoryInboundEmailRepository implements InboundEmailRepository {
  readonly accounts = new Map<string, { email: string; connected: boolean }>();
  readonly leads = new Map<string, string>();
  readonly messages = new Map<
    string,
    { conversationId: string; threadId: string; bodyText: string | null }
  >();
  readonly conversations = new Map<
    string,
    { id: string; leadId: string | null; lastInboundAt: Date | null }
  >();
  private queue = Promise.resolve();
  failNext = false;

  addAccount(context: TrustedEmailAccountContext, email: string): void {
    this.accounts.set(this.accountKey(context), { email, connected: true });
  }

  addLead(tenantId: string, email: string, leadId = randomUUID()): string {
    this.leads.set(`${tenantId}:${email.toLowerCase()}`, leadId);
    return leadId;
  }

  async processThread(
    context: TrustedEmailAccountContext,
    messages: NormalizedEmailInput[],
  ): Promise<InboundThreadResult> {
    let release = () => {};
    const previous = this.queue;
    this.queue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      const account = this.accounts.get(this.accountKey(context));
      if (!account) throw new HttpError(404, "Email account not found.");
      if (!account.connected) throw new HttpError(409, "Email account is not connected.");

      const firstMessage = messages[0];
      if (!firstMessage) {
        return { createdCount: 0, duplicateCount: 0, conversationId: null };
      }
      const threadId = firstMessage.providerThreadId;
      const conversationKey = `${context.tenantId}:${context.emailAccountId}:${threadId}`;
      const uniqueMessages = [
        ...new Map(messages.map((item) => [item.providerMessageId, item])).values(),
      ];
      const newMessages: NormalizedEmailInput[] = [];
      let duplicateCount = messages.length - uniqueMessages.length;
      for (const item of uniqueMessages) {
        const key = this.messageKey(context, item.providerMessageId);
        const existing = this.messages.get(key);
        if (existing) {
          if (existing.threadId !== item.providerThreadId) {
            throw new HttpError(409, "Provider message is already associated with another thread.");
          }
          duplicateCount += 1;
        } else {
          newMessages.push(item);
        }
      }
      const existingConversation = this.conversations.get(conversationKey);
      if (!newMessages.length) {
        return {
          createdCount: 0,
          duplicateCount,
          conversationId: existingConversation?.id ?? null,
        };
      }

      const recipients = [
        ...new Set(
          newMessages.flatMap((item) =>
            participantEmailsForLead(item.from, [...item.to, ...item.cc], account.email),
          ),
        ),
      ];
      const leadId =
        recipients
          .map((email) => this.leads.get(`${context.tenantId}:${email}`))
          .find((value): value is string => value !== undefined) ?? null;
      const conversation = existingConversation ?? {
        id: randomUUID(),
        leadId,
        lastInboundAt: null,
      };
      const nextInboundAt = newMessages
        .filter((item) => item.from !== account.email.toLowerCase())
        .reduce<Date | null>(
          (latest, item) =>
            !latest || item.receivedAt > latest ? item.receivedAt : latest,
          null,
        );
      if (!conversation.leadId && leadId) conversation.leadId = leadId;
      if (
        nextInboundAt &&
        (!conversation.lastInboundAt || nextInboundAt > conversation.lastInboundAt)
      ) {
        conversation.lastInboundAt = nextInboundAt;
      }
      const stagedMessages = newMessages.map((item) => ({
        key: this.messageKey(context, item.providerMessageId),
        value: {
          conversationId: conversation.id,
          threadId: item.providerThreadId,
          bodyText: item.bodyText,
        },
      }));

      if (this.failNext) {
        this.failNext = false;
        throw new Error("Injected transaction failure.");
      }

      this.conversations.set(conversationKey, conversation);
      for (const item of stagedMessages) this.messages.set(item.key, item.value);
      return {
        createdCount: newMessages.length,
        duplicateCount,
        conversationId: conversation.id,
      };
    } finally {
      release();
    }
  }

  private accountKey(context: TrustedEmailAccountContext): string {
    return `${context.tenantId}:${context.emailAccountId}`;
  }

  private messageKey(context: TrustedEmailAccountContext, messageId: string): string {
    return `${this.accountKey(context)}:${messageId}`;
  }
}

function setup() {
  const repository = new MemoryInboundEmailRepository();
  repository.addAccount({ tenantId: TENANT_A, emailAccountId: ACCOUNT_A }, "support@example.com");
  return {
    repository,
    service: new InboundEmailService(repository),
    context: { tenantId: TENANT_A, emailAccountId: ACCOUNT_A },
  };
}

test("email parser extracts and normalizes sender and recipient addresses", () => {
  assert.deepEqual(
    extractEmailAddresses("Alice <ALICE@example.com>, Bob <bob@example.com>"),
    ["alice@example.com", "bob@example.com"],
  );
  const normalized = normalizeEmailMessage(message());
  assert.equal(normalized.from, "alice@example.com");
  assert.deepEqual(normalized.to, ["support@example.com"]);
  assert.equal(normalized.subject, "Hello team");
  assert.equal(normalized.bodyText, "Plain text <script>not executable</script>");
});

test("invalid addresses, timestamps, thread identifiers, and HTML references are rejected", () => {
  assert.throws(() => normalizeEmailMessage(message({ from: "not-an-email" })), HttpError);
  assert.throws(() => normalizeEmailMessage(message({ receivedAt: "not-a-date" })), HttpError);
  assert.throws(() => normalizeEmailMessage(message({ providerThreadId: "" })), HttpError);
  assert.throws(
    () => normalizeEmailMessage(message({ bodyHtmlRef: "<script>alert(1)</script>" })),
    HttpError,
  );
});

test("message-level tenant identifiers are rejected rather than trusted", async () => {
  const { service, context } = setup();
  await assert.rejects(
    service.processThread(context, [message({ tenantId: TENANT_B })]),
    HttpError,
  );
});

test("lead matching is exact, tenant-scoped, and excludes the mailbox address", async () => {
  const { repository, service, context } = setup();
  const leadId = repository.addLead(TENANT_A, "alice@example.com");
  repository.addLead(TENANT_B, "alice@example.com");
  const result = await service.processThread(context, [message()]);
  assert.equal(result.createdCount, 1);
  assert.equal(
    repository.conversations.get(`${TENANT_A}:${ACCOUNT_A}:provider-thread-1`)?.leadId,
    leadId,
  );
  assert.deepEqual(
    participantEmailsForLead(
      "alice@example.com",
      ["support@example.com", "other@example.com"],
      "support@example.com",
    ),
    ["alice@example.com", "other@example.com"],
  );
});

test("messages without an exact active lead match leave the conversation unassociated", async () => {
  const { repository, service, context } = setup();
  repository.addLead(TENANT_A, "alice@other.example");
  await service.processThread(context, [message({ from: "alice@example.com" })]);
  assert.equal(
    repository.conversations.get(`${TENANT_A}:${ACCOUNT_A}:provider-thread-1`)?.leadId,
    null,
  );
});

test("conversation is created once per tenant, account, and provider thread", async () => {
  const { repository, service, context } = setup();
  const first = await service.processThread(context, [message()]);
  const second = await service.processThread(context, [
    message({
      providerMessageId: "provider-message-2",
      receivedAt: "2026-03-02T12:00:00.000Z",
    }),
  ]);
  assert.equal(first.conversationId, second.conversationId);
  assert.equal(repository.conversations.size, 1);

  repository.addAccount({ tenantId: TENANT_A, emailAccountId: ACCOUNT_B }, "other@example.com");
  const otherAccount = await service.processThread(
    { tenantId: TENANT_A, emailAccountId: ACCOUNT_B },
    [message()],
  );
  assert.notEqual(otherAccount.conversationId, first.conversationId);
  repository.addAccount({ tenantId: TENANT_B, emailAccountId: ACCOUNT_A }, "third@example.com");
  const otherTenant = await service.processThread(
    { tenantId: TENANT_B, emailAccountId: ACCOUNT_A },
    [message()],
  );
  assert.notEqual(otherTenant.conversationId, first.conversationId);
});

test("duplicate provider IDs within a thread create only one message", async () => {
  const { repository, service, context } = setup();
  const result = await service.processThread(context, [
    message(),
    message({ bodyText: "duplicate row" }),
  ]);
  assert.equal(result.createdCount, 1);
  assert.equal(result.duplicateCount, 1);
  assert.equal(repository.messages.size, 1);
});

test("concurrent duplicate messages are idempotent and do not overwrite stored content", async () => {
  const { repository, service, context } = setup();
  const [first, second] = await Promise.all([
    service.processThread(context, [message()]),
    service.processThread(context, [message({ bodyText: "changed replay content" })]),
  ]);
  assert.equal(first.createdCount + second.createdCount, 1);
  assert.equal(first.duplicateCount + second.duplicateCount, 1);
  assert.equal(repository.messages.size, 1);
  assert.equal(
    repository.messages.get(`${TENANT_A}:${ACCOUNT_A}:provider-message-1`)?.bodyText,
    "Plain text <script>not executable</script>",
  );
});

test("failed processing leaves no staged message and can be retried", async () => {
  const { repository, service, context } = setup();
  repository.failNext = true;
  await assert.rejects(service.processThread(context, [message()]), /Injected transaction failure/);
  assert.equal(repository.messages.size, 0);
  assert.equal(repository.conversations.size, 0);
  const retry = await service.processThread(context, [message()]);
  assert.equal(retry.createdCount, 1);
  assert.equal(repository.messages.size, 1);
});

test("unknown tenant or account context cannot process messages", async () => {
  const { service } = setup();
  await assert.rejects(
    service.processThread(
      { tenantId: TENANT_B, emailAccountId: ACCOUNT_A },
      [message()],
    ),
    (error: unknown) => error instanceof HttpError && error.statusCode === 404,
  );
});

test("disconnected email accounts are rejected", async () => {
  const { repository, service, context } = setup();
  const account = repository.accounts.get(`${TENANT_A}:${ACCOUNT_A}`);
  assert.ok(account);
  account.connected = false;
  await assert.rejects(
    service.processThread(context, [message()]),
    (error: unknown) => error instanceof HttpError && error.statusCode === 409,
  );
});

test("messages from more than one provider thread are rejected as a batch", async () => {
  const { service, context } = setup();
  await assert.rejects(
    service.processThread(context, [
      message(),
      message({ providerMessageId: "provider-message-2", providerThreadId: "another-thread" }),
    ]),
    HttpError,
  );
});
