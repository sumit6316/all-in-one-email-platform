import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import express from "express";
import type { ErrorRequestHandler } from "express";
import { test } from "node:test";
import type { PrismaClient } from "../src/generated/prisma/client.ts";
import type { Authenticator } from "../src/auth/auth.middleware.ts";
import type { MembershipRecord } from "../src/auth/auth.types.ts";
import type { AuditLogRepository, AuditLogRecord } from "../src/modules/audit-logs/audit-log.types.ts";
import type { AnalyticsRepository } from "../src/modules/analytics/analytics.types.ts";
import type { AlertRecord, AlertRepository } from "../src/modules/alerts/alert.types.ts";
import type { PipelineEventRecord, PipelineEventRepository } from "../src/modules/pipeline-events/pipeline-events.types.ts";
import type { DevInboundDependencies } from "../src/modules/dev-inbound/dev-inbound.types.ts";

process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "silent";
process.env.DATABASE_URL ??= "postgresql://test:test@localhost/test";
process.env.DIRECT_URL ??= "postgresql://test:test@localhost/test";
process.env.JWT_ACCESS_SECRET ??= `${randomUUID()}${randomUUID()}`;

const TENANT_A = randomUUID();
const TENANT_B = randomUUID();
const USER_ID = randomUUID();
const SESSION_ID = randomUUID();
const MEMBERSHIP_ID = randomUUID();
const ALERT_ID = randomUUID();
const EVENT_ID = randomUUID();
const NOW = new Date("2026-03-01T12:00:00.000Z");

const [
  { createAccessToken },
  { createAuditLogRouter },
  { AuditLogService },
  { AnalyticsService },
  { SystemService },
  { PrismaSystemStatusRepository },
  { AlertService },
  { PipelineEventService },
  { DevInboundService },
  { createDevInboundRouter },
  { createPipelineEventRouter },
] = await Promise.all([
  import("../src/auth/token-service.ts"),
  import("../src/modules/audit-logs/audit-log.routes.ts"),
  import("../src/modules/audit-logs/audit-log.service.ts"),
  import("../src/modules/analytics/analytics.service.ts"),
  import("../src/modules/system/system.service.ts"),
  import("../src/modules/system/system.repository.ts"),
  import("../src/modules/alerts/alert.service.ts"),
  import("../src/modules/pipeline-events/pipeline-events.service.ts"),
  import("../src/modules/dev-inbound/dev-inbound.service.ts"),
  import("../src/modules/dev-inbound/dev-inbound.routes.ts"),
  import("../src/modules/pipeline-events/pipeline-events.routes.ts"),
]);

const testErrorHandler: ErrorRequestHandler = (error: unknown, _request, response, _next) => {
  const candidate = error as { statusCode?: unknown; message?: unknown };
  const status = typeof candidate.statusCode === "number" ? candidate.statusCode : 500;
  response.status(status).json({
    error: status === 403 ? "Forbidden" : status === 404 ? "Not Found" : status === 409 ? "Conflict" : "Bad Request",
    message: typeof candidate.message === "string" ? candidate.message : "Request failed.",
  });
};

function membership(permissions: string[], tenantId = TENANT_A): MembershipRecord {
  return {
    id: MEMBERSHIP_ID,
    status: "active",
    tenant: { id: tenantId, name: "Tenant", slug: "tenant", status: "active" },
    role: {
      id: randomUUID(),
      name: "Member",
      tenantId,
      systemRole: false,
      permissions,
    },
  };
}

function auth(permissions: string[] = ["audit:read"], tenantId = TENANT_A): Authenticator {
  return {
    authenticateSession: async () => {},
    activeMembership: async () => membership(permissions, tenantId),
  };
}

async function withServer(app: express.Express, callback: (baseUrl: string) => Promise<void>) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Local test server did not bind.");
  try {
    await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
}

const auditRecord: AuditLogRecord = {
  id: randomUUID(),
  timestamp: NOW,
  event: "alert.blocked user@example.test",
  classification: "interested",
  confidence: 0.9,
  ruleApplied: "human_review",
  outcome: "Blocked",
  source: "worker",
};

test("audit log service redacts PII, omits metadata, and returns a bounded cursor", async () => {
  let observedTenant = "";
  let observedRange: { from: Date; to: Date } | null = null;
  const repository: AuditLogRepository = {
    list: async (tenantId, _query, range) => {
      observedTenant = tenantId;
      observedRange = range;
      return { logs: [auditRecord], hasMore: true };
    },
  };
  const service = new AuditLogService(repository, () => NOW);
  const result = await service.list(TENANT_A, { limit: "1" });
  assert.equal(observedTenant, TENANT_A);
  assert.ok(observedRange);
  assert.equal(result.logs[0]?.event, "alert.blocked [redacted]");
  assert.ok(result.pagination.nextCursor);
  assert.deepEqual(Object.keys(result.logs[0] ?? {}).sort(), [
    "classification",
    "confidence",
    "event",
    "id",
    "outcome",
    "ruleApplied",
    "source",
    "timestamp",
  ]);
});

test("audit route derives tenant from the bearer token and denies missing permission", async () => {
  const seenTenants: string[] = [];
  const repository: AuditLogRepository = {
    list: async (tenantId) => {
      seenTenants.push(tenantId);
      return { logs: [], hasMore: false };
    },
  };
  const app = express();
  app.use("/api/logs", createAuditLogRouter(auth(), repository));
  app.use(testErrorHandler);
  const token = await createAccessToken(USER_ID, SESSION_ID, TENANT_A);
  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/logs?tenantId=${TENANT_B}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 400);
    const allowed = await fetch(`${baseUrl}/api/logs`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(allowed.status, 200);
    assert.deepEqual(seenTenants, [TENANT_A]);
  });

  const deniedApp = express();
  deniedApp.use("/api/logs", createAuditLogRouter(auth([]), repository));
  deniedApp.use(testErrorHandler);
  await withServer(deniedApp, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/logs`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 403);
  });
});

test("analytics service enforces a positive bounded range and tenant-scopes repository calls", async () => {
  let tenant = "";
  let range: { from: Date; to: Date } | null = null;
  const repository: AnalyticsRepository = {
    getMetrics: async (tenantId, inputRange) => {
      tenant = tenantId;
      range = inputRange;
      return {
        totalLeads: 2,
        outboundMessagesSubmitted: 1,
        inboundReplies: 3,
        interestedLeads: 1,
        pendingApprovals: 1,
        blockedActions: 0,
      };
    },
  };
  const service = new AnalyticsService(repository, () => NOW);
  const result = await service.getMetrics(TENANT_A, {});
  assert.equal(tenant, TENANT_A);
  assert.ok(range);
  assert.equal(result.metrics.outboundMessagesSubmitted, 1);
  await assert.rejects(
    service.getMetrics(TENANT_A, {
      from: "2025-01-01T00:00:00.000Z",
      to: "2026-03-01T00:00:00.000Z",
    }),
    (error: unknown) => typeof error === "object" && error !== null && "statusCode" in error && error.statusCode === 400,
  );
});

test("system pause validates input and records the tenant control transition", async () => {
  let observed: {
    tenantId: string;
    membershipId: string;
    paused: boolean;
    reason: string | null;
  } | null = null;
  const service = new SystemService({
    getStatus: async () => ({
      state: "running",
      sendingPaused: false,
      pauseReason: null,
      updatedAt: NOW.toISOString(),
    }),
    setPause: async (tenantId, membershipId, paused, reason) => {
      observed = { tenantId, membershipId, paused, reason };
      return {
        state: paused ? "paused" : "running",
        sendingPaused: paused,
        pauseReason: reason,
        updatedAt: NOW.toISOString(),
      };
    },
  }, () => NOW);
  assert.equal((await service.getStatus(TENANT_A)).sendingPaused, false);
  const result = await service.pause(TENANT_A, MEMBERSHIP_ID, {
    paused: true,
    reason: "maintenance",
  });
  assert.deepEqual(observed, {
    tenantId: TENANT_A,
    membershipId: MEMBERSHIP_ID,
    paused: true,
    reason: "maintenance",
  });
  assert.equal(result.state, "paused");
  await assert.rejects(
    service.pause(TENANT_A, MEMBERSHIP_ID, { paused: "yes" }),
    (error: unknown) => typeof error === "object" && error !== null && "statusCode" in error && error.statusCode === 400,
  );
});

test("system resume fails closed while the stored status is in an error state", async () => {
  let updateCalls = 0;
  let auditCalls = 0;
  const prisma = {
    $transaction: async (callback: (transaction: unknown) => Promise<unknown>) =>
      callback({
        systemControl: {
          createMany: async () => ({ count: 0 }),
          updateMany: async () => {
            updateCalls += 1;
            return { count: 1 };
          },
        },
        $queryRaw: async () => [{
          state: "error",
          sendingPaused: true,
          pauseReason: "Worker failure",
        }],
        auditLog: {
          create: async () => {
            auditCalls += 1;
          },
        },
      }),
  };
  const repository = new PrismaSystemStatusRepository(prisma as unknown as PrismaClient);

  for (const paused of [false, true]) {
    await assert.rejects(
      repository.setPause(TENANT_A, MEMBERSHIP_ID, paused, null, NOW),
      (error: unknown) => typeof error === "object" && error !== null && "statusCode" in error && error.statusCode === 409,
    );
  }
  assert.equal(updateCalls, 0);
  assert.equal(auditCalls, 0);
});

function alertRecord(status: AlertRecord["status"] = "pending"): AlertRecord {
  return {
    id: ALERT_ID,
    conversationId: randomUUID(),
    leadId: null,
    status,
    intent: "interested",
    confidence: 0.8,
    urgency: "high",
    reason: "Review required.",
    preview: "A short preview.",
    draft: "Suggested response.",
    receivedAt: NOW,
    resolvedAt: status === "pending" ? null : NOW,
    conversation: { subject: "Re: inquiry", humanTakeover: status === "taken_over", suggestedReply: null },
    lead: null,
  };
}

test("alert approve/edit fail closed without an immutable draft association; dismiss reports races", async () => {
  let dismissed = 0;
  const record = alertRecord();
  const repository: AlertRepository = {
    list: async () => ({ alerts: [record], total: 1 }),
    getActionRecord: async () => ({ id: ALERT_ID, conversationId: record.conversationId, status: "pending" }),
    dismiss: async () => { dismissed += 1; return "conflict"; },
    getById: async () => record,
  };
  const service = new AlertService(
    repository,
    { start: async () => ({ conversationId: record.conversationId, takeoverId: randomUUID(), active: true }) },
    {
      getById: async () => ({
        conversation: {
          id: record.conversationId, leadName: "Unknown", leadEmail: "", company: "", subject: "Re: inquiry",
          status: "needs_review", reviewStatus: "needs_review", intent: "interested", confidence: 0.8,
          urgency: "high", reason: "", summary: "", humanTakeover: false, messages: [],
          suggestedReply: "", updatedAt: NOW.toISOString(), lastActivityAt: NOW.toISOString(),
          assignedMembershipId: null, assignedMember: null,
        },
        emailAccount: null,
        activeTakeover: null,
        alerts: [],
      }),
    },
    () => NOW,
  );
  const context = { tenantId: TENANT_A, membershipId: MEMBERSHIP_ID, userId: USER_ID };
  await assert.rejects(
    service.action(context, ALERT_ID, { action: "approve" }),
    (error: unknown) => typeof error === "object" && error !== null && "statusCode" in error && error.statusCode === 409,
  );
  await assert.rejects(
    service.action(context, ALERT_ID, { action: "dismiss" }),
    (error: unknown) => typeof error === "object" && error !== null && "statusCode" in error && error.statusCode === 409,
  );
  assert.equal(dismissed, 1);
});

test("pipeline event service tenant-checks replay cursors and removes unallowlisted metadata", async () => {
  const event: PipelineEventRecord = {
    id: EVENT_ID,
    occurredAt: NOW,
    step: "intelligence.completed",
    label: "Intelligence completed",
    status: "success",
    safeMessage: "Classification complete.",
    metadata: {
      intent: "interested",
      bodyText: "private email body",
      recipient: "person@example.test",
      confidence: 0.92,
    },
  };
  const repository: PipelineEventRepository = {
    getCursor: async (tenantId, id) => tenantId === TENANT_A && id === EVENT_ID
      ? { id, occurredAt: NOW }
      : null,
    listAfter: async () => [event],
    listRecent: async () => [event],
  };
  const service = new PipelineEventService(repository);
  const cursor = await service.cursor(TENANT_A, EVENT_ID);
  assert.ok(cursor);
  const [mapped] = await service.after(TENANT_A, cursor);
  assert.deepEqual(mapped?.meta, { intent: "interested", confidence: 0.92 });
  assert.equal(mapped?.message, "Classification complete.");
  await assert.rejects(service.cursor(TENANT_B, EVENT_ID), /Last-Event-ID/);
});

test("authenticated pipeline stream emits named events with replay IDs", async () => {
  const event: PipelineEventRecord = {
    id: EVENT_ID,
    occurredAt: NOW,
    step: "intelligence.completed",
    label: "Intelligence completed",
    status: "success",
    safeMessage: "Classification complete.",
    metadata: {},
  };
  const repository: PipelineEventRepository = {
    getCursor: async () => ({ id: EVENT_ID, occurredAt: NOW }),
    listAfter: async () => [],
    listRecent: async () => [event],
  };
  const app = express();
  app.use(createPipelineEventRouter(auth(["pipeline:read"]), repository));
  app.use(testErrorHandler);
  const token = await createAccessToken(USER_ID, SESSION_ID, TENANT_A);
  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
    const reader = response.body?.getReader();
    assert.ok(reader);
    const first = await reader.read();
    const frame = new TextDecoder().decode(first.value);
    assert.match(frame, new RegExp(`id: ${EVENT_ID}`));
    assert.match(frame, /event: PIPELINE_TRACE/);
    assert.match(frame, /data:.*Classification complete/);
    await reader.cancel();
  });
});

test("pipeline stream reports initialization errors before opening the stream", async () => {
  const repository: PipelineEventRepository = {
    getCursor: async () => null,
    listAfter: async () => [],
    listRecent: async () => { throw new Error("database unavailable"); },
  };
  const app = express();
  app.use(createPipelineEventRouter(auth(["pipeline:read"]), repository));
  app.use(testErrorHandler);
  const token = await createAccessToken(USER_ID, SESSION_ID, TENANT_A);
  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 500);
    assert.doesNotMatch(response.headers.get("content-type") ?? "", /text\/event-stream/);
  });
});

test("development simulator uses the one connected account from tenant context and rejects ambiguous selection", async () => {
  let activeTenant = "";
  let activeAccount = "";
  let receivedMessage: unknown;
  const dependencies: DevInboundDependencies = {
    repository: {
      listConnectedAccounts: async (tenantId) => {
        activeTenant = tenantId;
        return [{ id: randomUUID(), email: "agent@example.test" }];
      },
    },
    processor: {
      processThread: async (context, messages) => {
        activeAccount = context.emailAccountId;
        receivedMessage = messages[0];
        return { createdCount: 1, duplicateCount: 0, conversationId: randomUUID() };
      },
    },
  };
  const service = new DevInboundService(dependencies, () => NOW, () => "test-id");
  const result = await service.simulate(TENANT_A, {
    fromEmail: "lead@example.test",
    subject: "Hello",
    body: "Question",
  });
  assert.equal(activeTenant, TENANT_A);
  assert.ok(activeAccount);
  assert.equal(result.accepted, true);
  assert.equal(result.source, "development_simulator");
  assert.equal((receivedMessage as { to: string[] }).to[0], "agent@example.test");

  const ambiguous = new DevInboundService({
    ...dependencies,
    repository: {
      listConnectedAccounts: async () => [
        { id: randomUUID(), email: "one@example.test" },
        { id: randomUUID(), email: "two@example.test" },
      ],
    },
  });
  await assert.rejects(
    ambiguous.simulate(TENANT_A, { fromEmail: "lead@example.test", subject: "", body: "" }),
    (error: unknown) => typeof error === "object" && error !== null && "statusCode" in error && error.statusCode === 409,
  );
  await assert.rejects(
    service.simulate(TENANT_A, { tenantId: TENANT_B, fromEmail: "lead@example.test", subject: "", body: "" }),
    (error: unknown) => typeof error === "object" && error !== null && "statusCode" in error && error.statusCode === 400,
  );
});

test("development simulator route is not registered outside development", async () => {
  const router = createDevInboundRouter(auth(["inbound:simulate"]), {
    repository: { listConnectedAccounts: async () => [] },
    processor: { processThread: async () => ({ createdCount: 0, duplicateCount: 0, conversationId: null }) },
  }, "production");
  const app = express();
  app.use("/api/dev/inbound", router);
  app.use(testErrorHandler);
  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/dev/inbound/simulate`, { method: "POST" });
    assert.equal(response.status, 404);
  });
});

test("development simulator route requires permission and never accepts a tenant from payload", async () => {
  const calls: string[] = [];
  const router = createDevInboundRouter(auth(["inbound:simulate"]), {
    repository: {
      listConnectedAccounts: async (tenantId) => {
        calls.push(`tenant:${tenantId}`);
        return [{ id: randomUUID(), email: "agent@example.test" }];
      },
    },
    processor: {
      processThread: async (context) => {
        calls.push(`account:${context.emailAccountId}`);
        return { createdCount: 1, duplicateCount: 0, conversationId: randomUUID() };
      },
    },
  }, "development");
  const app = express();
  app.use(express.json());
  app.use("/api/dev/inbound", router);
  app.use(testErrorHandler);
  const token = await createAccessToken(USER_ID, SESSION_ID, TENANT_A);
  await withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/dev/inbound/simulate`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        fromEmail: "lead@example.test",
        subject: "Hello",
        body: "Question",
        tenantId: TENANT_B,
      }),
    });
    assert.equal(response.status, 400);
    assert.deepEqual(calls, []);
  });

  const deniedApp = express();
  deniedApp.use(express.json());
  deniedApp.use("/api/dev/inbound", createDevInboundRouter(auth([]), {
    repository: { listConnectedAccounts: async () => [] },
    processor: { processThread: async () => ({ createdCount: 0, duplicateCount: 0, conversationId: null }) },
  }, "development"));
  deniedApp.use(testErrorHandler);
  await withServer(deniedApp, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/dev/inbound/simulate`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        fromEmail: "lead@example.test",
        subject: "Hello",
        body: "Question",
      }),
    });
    assert.equal(response.status, 403);
  });
});
