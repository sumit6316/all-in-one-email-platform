import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import { HttpError } from "../src/errors/http-error.ts";
import { PrismaConversationRepository } from "../src/modules/conversations/conversation.repository.ts";
import { ConversationQueryService } from "../src/modules/conversations/conversation-query.service.ts";
import { ConversationTakeoverService } from "../src/modules/conversations/conversation-takeover.service.ts";

function databaseName(url: URL): string {
  return decodeURIComponent(url.pathname.replace(/^\/+/, ""));
}

function integrationSkipReason(): string | undefined {
  const testUrl = process.env.CONVERSATIONS_TEST_DATABASE_URL;
  if (!testUrl || process.env.CONVERSATIONS_TEST_DATABASE_ACKNOWLEDGED !== "isolated") {
    return "Set CONVERSATIONS_TEST_DATABASE_URL and CONVERSATIONS_TEST_DATABASE_ACKNOWLEDGED=isolated to run conversation PostgreSQL integration tests.";
  }
  try {
    const isolatedUrl = new URL(testUrl);
    if (!["postgres:", "postgresql:"].includes(isolatedUrl.protocol)) {
      return "CONVERSATIONS_TEST_DATABASE_URL must be a PostgreSQL URL.";
    }
    if (!["localhost", "127.0.0.1", "::1"].includes(isolatedUrl.hostname)) {
      return "Conversation integration tests require a loopback-hosted isolated test database.";
    }
    if (!databaseName(isolatedUrl).toLowerCase().endsWith("_test")) {
      return "The conversation integration database name must end with _test.";
    }
    for (const applicationUrl of [process.env.DATABASE_URL, process.env.DIRECT_URL]) {
      if (!applicationUrl) continue;
      const application = new URL(applicationUrl);
      if (
        isolatedUrl.hostname === application.hostname &&
        databaseName(isolatedUrl) === databaseName(application)
      ) {
        return "The conversation integration database must differ from the configured application database.";
      }
    }
  } catch {
    return "CONVERSATIONS_TEST_DATABASE_URL must be a valid isolated PostgreSQL URL.";
  }
  return undefined;
}

const skipReason = integrationSkipReason();

test(
  "conversation PostgreSQL transactions enforce concurrent takeover and tenant isolation",
  { skip: skipReason ?? false },
  async () => {
    const connectionString = process.env.CONVERSATIONS_TEST_DATABASE_URL;
    assert.ok(connectionString);
    const prisma = new PrismaClient({
      adapter: new PrismaNeon({ connectionString }),
    });
    const repository = new PrismaConversationRepository(prisma);
    const queryService = new ConversationQueryService(repository);
    const takeoverService = new ConversationTakeoverService(repository);
    const fixtures = [
      { tenantId: randomUUID(), userId: randomUUID(), membershipId: randomUUID() },
      { tenantId: randomUUID(), userId: randomUUID(), membershipId: randomUUID() },
    ];
    const conversationId = randomUUID();
    const roleIds = fixtures.map(() => randomUUID());

    try {
      await prisma.$connect();
      for (const [index, fixture] of fixtures.entries()) {
        await prisma.tenant.create({
          data: {
            id: fixture.tenantId,
            name: `Conversation Integration ${index}`,
            slug: `conversation-integration-${fixture.tenantId}`,
            status: "active",
          },
        });
        await prisma.user.create({
          data: {
            id: fixture.userId,
            emailNormalized: `${fixture.userId}@example.test`,
            name: `Conversation Tester ${index}`,
            status: "active",
          },
        });
        await prisma.role.create({
          data: {
            id: roleIds[index]!,
            tenantId: fixture.tenantId,
            name: "integration-member",
            permissions: [],
          },
        });
        await prisma.membership.create({
          data: {
            id: fixture.membershipId,
            tenantId: fixture.tenantId,
            userId: fixture.userId,
            roleId: roleIds[index]!,
            status: "active",
          },
        });
      }
      await prisma.conversation.create({
        data: {
          id: conversationId,
          tenantId: fixtures[0]!.tenantId,
          subject: "Integration conversation",
          status: "open",
          reviewStatus: "needs_review",
          intent: "unknown",
          urgency: "normal",
        },
      });

      const results = await Promise.allSettled([
        takeoverService.start(
          {
            tenantId: fixtures[0]!.tenantId,
            membershipId: fixtures[0]!.membershipId,
            userId: fixtures[0]!.userId,
          },
          conversationId,
        ),
        takeoverService.start(
          {
            tenantId: fixtures[0]!.tenantId,
            membershipId: fixtures[0]!.membershipId,
            userId: fixtures[0]!.userId,
          },
          conversationId,
        ),
      ]);
      assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
      const rejected = results.find((result) => result.status === "rejected");
      assert.ok(rejected && rejected.status === "rejected");
      assert.ok(rejected.reason instanceof HttpError);
      assert.equal(rejected.reason.statusCode, 409);

      await assert.rejects(
        queryService.getById(fixtures[1]!.tenantId, conversationId),
        (error: unknown) => error instanceof HttpError && error.statusCode === 404,
      );
      await assert.rejects(
        takeoverService.start(
          {
            tenantId: fixtures[1]!.tenantId,
            membershipId: fixtures[1]!.membershipId,
            userId: fixtures[1]!.userId,
          },
          conversationId,
        ),
        (error: unknown) => error instanceof HttpError && error.statusCode === 404,
      );
    } finally {
      await prisma.tenant.deleteMany({
        where: { id: { in: fixtures.map((fixture) => fixture.tenantId) } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: fixtures.map((fixture) => fixture.userId) } },
      });
      await prisma.$disconnect();
    }
  },
);
