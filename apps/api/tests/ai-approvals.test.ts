import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { before, test } from "node:test";
import express from "express";
import type {
  ApprovalActor,
  ApprovalMutationResult,
  ApprovalRecord,
  ApprovalRepository,
} from "../src/modules/ai-approvals/ai-approvals.types.ts";

process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "silent";
process.env.DATABASE_URL ??= "postgresql://test:test@localhost/test";
process.env.DIRECT_URL ??= "postgresql://test:test@localhost/test";
process.env.JWT_ACCESS_SECRET ??= randomUUID() + randomUUID();

const tenantId = randomUUID();
const userId = randomUUID();
const membershipId = randomUUID();
const sessionId = randomUUID();
const approvalId = randomUUID();
const draftId = randomUUID();
let createAccessToken: typeof import("../src/auth/token-service.ts").createAccessToken;
let createRouter: typeof import("../src/modules/ai-approvals/ai-approvals.routes.ts").createAiApprovalRouter;
let errorHandler: typeof import("../src/middleware/error-handler.ts").errorHandler;
let notFoundHandler: typeof import("../src/middleware/error-handler.ts").notFoundHandler;
let requestLogger: typeof import("../src/middleware/request-logger.ts").requestLogger;

before(async () => {
  ({ createAccessToken } = await import("../src/auth/token-service.ts"));
  ({ createAiApprovalRouter: createRouter } = await import(
    "../src/modules/ai-approvals/ai-approvals.routes.ts"
  ));
  ({ errorHandler, notFoundHandler } = await import(
    "../src/middleware/error-handler.ts"
  ));
  ({ requestLogger } = await import("../src/middleware/request-logger.ts"));
});

function approval(status: ApprovalRecord["status"] = "pending"): ApprovalRecord {
  return {
    id: approvalId,
    tenantId,
    conversationId: randomUUID(),
    outboundMessageId: randomUUID(),
    draftVersionId: draftId,
    status,
    action: null,
    approvedDraftHash: null,
    requestedByMembershipId: membershipId,
    decidedByMembershipId: null,
    createdAt: new Date("2026-04-04T10:00:00.000Z"),
    decidedAt: null,
    outboundStatus: status === "pending" ? "pending_approval" : "approved",
    recipientEmail: "customer@example.com",
    emailAccount: "team@example.com",
    draft: {
      sourceMessageId: randomUUID(),
      versionNumber: 1,
      subject: "Re: Question",
      bodyText: "Here is the answer.",
      draftHash: "a".repeat(64),
      source: "ai",
    },
    conversation: {
      status: "open",
      intent: "faq",
      urgency: "normal",
      lead: { name: "Customer", company: "Example" },
    },
  };
}

class MemoryApprovalRepository implements ApprovalRepository {
  result: ApprovalMutationResult = { kind: "changed", approval: approval() };
  requestedActor: ApprovalActor | null = null;
  requestedConversationId: string | undefined;

  async submit(actor: ApprovalActor) {
    this.requestedActor = actor;
    return this.result;
  }

  async decide(actor: ApprovalActor, _approvalId: string, action: "approve" | "dismiss") {
    this.requestedActor = actor;
    return {
      kind: "changed" as const,
      approval: approval(action === "approve" ? "approved" : "rejected"),
    };
  }

  async requestChanges(actor: ApprovalActor) {
    this.requestedActor = actor;
    return this.result;
  }

  async get() {
    return approval();
  }

  async list(_tenantId: string, _status: unknown, _page: number, _limit: number, conversationId?: string) {
    this.requestedConversationId = conversationId;
    return { approvals: [approval()], total: 1 };
  }
}

test("approval routes require authentication, explicit permissions, and tenant context", async () => {
  const repository = new MemoryApprovalRepository();
  const app = express();
  let permissions: string[] = [];
  app.use(requestLogger);
  app.use(express.json());
  app.use(
    "/api/ai/approvals",
    createRouter(
      {
        authenticateSession: async () => undefined,
        activeMembership: async (resolvedUserId, resolvedTenantId) => ({
          id: membershipId,
          status: "active",
          tenant: {
            id: resolvedTenantId,
            name: "Tenant",
            slug: "tenant",
            status: "active",
          },
          role: {
            id: randomUUID(),
            name: "member",
            tenantId: resolvedTenantId,
            systemRole: false,
            permissions,
          },
        }),
      },
      repository,
    ),
  );
  app.use(notFoundHandler);
  app.use(errorHandler);
  const server = app.listen(0);
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}/api/ai/approvals`;
  const token = await createAccessToken(userId, sessionId, tenantId);

  try {
    const anonymous = await fetch(`${baseUrl}/drafts/${draftId}/submit`, {
      method: "POST",
    });
    assert.equal(anonymous.status, 401);

    const denied = await fetch(`${baseUrl}/drafts/${draftId}/submit`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(denied.status, 403);

    permissions = ["ai:replies:submit"];
    const allowed = await fetch(`${baseUrl}/drafts/${draftId}/submit`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: "{}",
    });
    assert.equal(allowed.status, 201);
    const payload = (await allowed.json()) as {
      approval: { status: string; emailSent: boolean };
    };
    assert.equal(payload.approval.status, "pending");
    assert.equal(payload.approval.emailSent, false);
    assert.equal(repository.requestedActor?.tenantId, tenantId);
    permissions = ["ai:replies:review"];
    const conversationId = randomUUID();
    const list = await fetch(`${baseUrl}?conversationId=${conversationId}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(list.status, 200);
    assert.equal(repository.requestedConversationId, conversationId);
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("approval changes validate content and never imply email delivery", async () => {
  const repository = new MemoryApprovalRepository();
  const app = express();
  let permissions = ["ai:replies:approve"];
  app.use(requestLogger);
  app.use(express.json());
  app.use(
    "/api/ai/approvals",
    createRouter(
      {
        authenticateSession: async () => undefined,
        activeMembership: async (_resolvedUserId, resolvedTenantId) => ({
          id: membershipId,
          status: "active",
          tenant: { id: resolvedTenantId, name: "Tenant", slug: "tenant", status: "active" },
          role: {
            id: randomUUID(),
            name: "reviewer",
            tenantId: resolvedTenantId,
            systemRole: false,
            permissions,
          },
        }),
      },
      repository,
    ),
  );
  app.use(notFoundHandler);
  app.use(errorHandler);
  const server = app.listen(0);
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}/api/ai/approvals`;
  const token = await createAccessToken(userId, sessionId, tenantId);

  try {
    const invalid = await fetch(`${baseUrl}/${approvalId}/request-changes`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ subject: "Bad\r\nHeader", bodyText: "Revision" }),
    });
    assert.equal(invalid.status, 400);

    const approved = await fetch(`${baseUrl}/${approvalId}/approve`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: "{}",
    });
    assert.equal(approved.status, 200);
    const payload = (await approved.json()) as {
      approval: { status: string; emailSent: boolean };
    };
    assert.equal(payload.approval.status, "approved");
    assert.equal(payload.approval.emailSent, false);
  } finally {
    server.close();
    await once(server, "close");
  }
});
