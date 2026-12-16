import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import { PrismaInboundEmailRepository } from "../src/modules/inbound-emails/inbound-email.repository.ts";
import { InboundEmailService } from "../src/modules/inbound-emails/inbound-email.service.ts";

function databaseName(url: URL): string {
  return decodeURIComponent(url.pathname.replace(/^\/+/, ""));
}

function integrationSkipReason(): string | undefined {
  const testUrl = process.env.INBOUND_EMAIL_TEST_DATABASE_URL;
  if (!testUrl || process.env.INBOUND_EMAIL_TEST_DATABASE_ACKNOWLEDGED !== "isolated") {
    return "Set INBOUND_EMAIL_TEST_DATABASE_URL and INBOUND_EMAIL_TEST_DATABASE_ACKNOWLEDGED=isolated to run inbound-email PostgreSQL integration tests.";
  }
  if (!process.env.DATABASE_URL) {
    return "DATABASE_URL is required to verify the integration database is separate.";
  }

  try {
    const isolatedUrl = new URL(testUrl);
    const applicationUrl = new URL(process.env.DATABASE_URL);
    if (!["postgres:", "postgresql:"].includes(isolatedUrl.protocol)) {
      return "INBOUND_EMAIL_TEST_DATABASE_URL must be a PostgreSQL URL.";
    }
    if (!databaseName(isolatedUrl).toLowerCase().endsWith("_test")) {
      return "The integration database name must end with _test.";
    }
    if (isolatedUrl.hostname === applicationUrl.hostname) {
      return "The integration test database must use a separate host from the configured application database.";
    }
  } catch {
    return "INBOUND_EMAIL_TEST_DATABASE_URL must be a valid isolated PostgreSQL URL.";
  }
  return undefined;
}

const skipReason = integrationSkipReason();

test(
  "inbound-email persistence PostgreSQL integration scenarios",
  { skip: skipReason ?? false },
  async () => {
    const connectionString = process.env.INBOUND_EMAIL_TEST_DATABASE_URL;
    assert.ok(connectionString);
    const prisma = new PrismaClient({
      adapter: new PrismaNeon({ connectionString }),
    });
    const repository = new PrismaInboundEmailRepository(prisma);
    const service = new InboundEmailService(repository);
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const accountA = randomUUID();
    const accountB = randomUUID();
    const accountC = randomUUID();

    try {
      await prisma.$connect();
      const threadIndexes = await prisma.$queryRaw<
        Array<{ indexname: string; indexdef: string }>
      >`
        SELECT indexname, indexdef
        FROM pg_indexes
        WHERE schemaname = current_schema()
          AND tablename = 'Conversation'
          AND indexname = 'Conversation_tenantId_emailAccountId_providerThreadId_key'
      `;
      assert.equal(threadIndexes.length, 1, "The test database must have the thread unique index.");
      assert.match(threadIndexes[0]!.indexdef, /UNIQUE INDEX/i);
      const messageIndexes = await prisma.$queryRaw<
        Array<{ indexname: string; indexdef: string }>
      >`
        SELECT indexname, indexdef
        FROM pg_indexes
        WHERE schemaname = current_schema()
          AND tablename = 'EmailMessage'
          AND indexname = 'EmailMessage_account_providerMessageId_key'
      `;
      assert.equal(
        messageIndexes.length,
        1,
        "The test database must have account-scoped message idempotency.",
      );
      assert.match(messageIndexes[0]!.indexdef, /UNIQUE INDEX/i);

      for (const [index, tenantId] of [tenantA, tenantB].entries()) {
        await prisma.tenant.create({
          data: {
            id: tenantId,
            name: `Inbound Integration ${index}`,
            slug: `inbound-integration-${tenantId}`,
            status: "active",
          },
        });
      }

      await prisma.emailAccount.createMany({
        data: [
          {
            id: accountA,
            tenantId: tenantA,
            provider: "gmail",
            emailNormalized: "support-a@example.test",
            status: "connected",
          },
          {
            id: accountB,
            tenantId: tenantB,
            provider: "gmail",
            emailNormalized: "support-b@example.test",
            status: "connected",
          },
          {
            id: accountC,
            tenantId: tenantA,
            provider: "gmail",
            emailNormalized: "support-c@example.test",
            status: "connected",
          },
        ],
      });

      const lead = await prisma.lead.create({
        data: {
          tenantId: tenantA,
          name: "Inbound Lead",
          emailNormalized: "alice@example.test",
          company: "Integration Test",
          status: "new",
          lastActivityAt: new Date(),
        },
        select: { id: true },
      });
      const inboundMessage = integrationMessage();

      const [first, concurrentReplay] = await Promise.all([
        service.processThread(
          { tenantId: tenantA, emailAccountId: accountA },
          [inboundMessage],
        ),
        service.processThread(
          { tenantId: tenantA, emailAccountId: accountA },
          [inboundMessage],
        ),
      ]);
      assert.equal(first.createdCount + concurrentReplay.createdCount, 1);
      assert.equal(first.duplicateCount + concurrentReplay.duplicateCount, 1);

      const saved = await prisma.emailMessage.findMany({
        where: {
          tenantId: tenantA,
          emailAccountId: accountA,
          providerMessageId: inboundMessage.providerMessageId,
        },
        select: { bodyText: true, conversationId: true, untrustedContent: true },
      });
      assert.equal(saved.length, 1);
      assert.equal(saved[0]?.bodyText, "Untrusted plain text");
      assert.equal(saved[0]?.untrustedContent, true);
      const conversation = await prisma.conversation.findFirstOrThrow({
        where: { id: saved[0]!.conversationId, tenantId: tenantA },
        select: { emailAccountId: true, providerThreadId: true, leadId: true },
      });
      assert.equal(conversation.emailAccountId, accountA);
      assert.equal(conversation.providerThreadId, inboundMessage.providerThreadId);
      assert.equal(conversation.leadId, lead.id);
      assert.equal(
        await prisma.auditLog.count({
          where: { tenantId: tenantA, conversationId: saved[0]!.conversationId },
        }),
        1,
      );
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { tenantId: tenantA, conversationId: saved[0]!.conversationId },
        select: { afterMetadata: true },
      });
      assert.equal(
        JSON.stringify(audit.afterMetadata).includes("refreshToken"),
        false,
        "Unrecognized provider metadata must not be persisted in audit data.",
      );

      const replay = await service.processThread(
        { tenantId: tenantA, emailAccountId: accountA },
        [integrationMessage({ bodyText: "Changed replay must not overwrite history" })],
      );
      assert.equal(replay.createdCount, 0);
      assert.equal(
        (
          await prisma.emailMessage.findFirstOrThrow({
            where: {
              tenantId: tenantA,
              emailAccountId: accountA,
              providerMessageId: inboundMessage.providerMessageId,
            },
            select: { bodyText: true },
          })
        ).bodyText,
        "Untrusted plain text",
      );

      const differentAccount = await service.processThread(
        { tenantId: tenantA, emailAccountId: accountC },
        [integrationMessage({ to: ["support-c@example.test"] })],
      );
      const differentTenant = await service.processThread(
        { tenantId: tenantB, emailAccountId: accountB },
        [integrationMessage({ to: ["support-b@example.test"] })],
      );
      assert.notEqual(differentAccount.conversationId, first.conversationId);
      assert.notEqual(differentTenant.conversationId, first.conversationId);
      assert.equal(await prisma.emailMessage.count({ where: { tenantId: tenantB } }), 1);
    } finally {
      await prisma.auditLog.deleteMany({
        where: { tenantId: { in: [tenantA, tenantB] } },
      });
      await prisma.emailMessage.deleteMany({
        where: { tenantId: { in: [tenantA, tenantB] } },
      });
      await prisma.conversation.deleteMany({
        where: { tenantId: { in: [tenantA, tenantB] } },
      });
      await prisma.lead.deleteMany({
        where: { tenantId: { in: [tenantA, tenantB] } },
      });
      await prisma.emailAccount.deleteMany({
        where: { tenantId: { in: [tenantA, tenantB] } },
      });
      await prisma.tenant.deleteMany({
        where: { id: { in: [tenantA, tenantB] } },
      });
      await prisma.$disconnect();
    }
  },
);

function integrationMessage(overrides: { bodyText?: string; to?: string[] } = {}) {
  return {
    providerMessageId: "same-provider-message",
    providerThreadId: "same-provider-thread",
    from: "Alice <ALICE@example.test>",
    to: ["Support <support-a@example.test>"],
    cc: [],
    subject: "Inbound integration message",
    bodyText: "Untrusted plain text",
    receivedAt: "2026-03-01T12:00:00.000Z",
    providerMetadata: { labelIds: ["INBOX"], refreshToken: "not-persisted" },
    ...overrides,
  };
}
