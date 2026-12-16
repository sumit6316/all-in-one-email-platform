import assert from "node:assert/strict";
import test from "node:test";
import { FollowUpWorker } from "../src/modules/follow-ups/follow-up.worker.ts";
import {
  followUpSequenceSchema,
} from "../src/modules/follow-ups/follow-up.validation.ts";
import { scheduleAtBusinessTime } from "../src/modules/follow-ups/follow-up-scheduling.ts";
import { cancelPendingFollowUps } from "../src/modules/follow-ups/follow-up-cancellation.repository.ts";
import { PrismaFollowUpRepository } from "../src/modules/follow-ups/follow-up.repository.ts";
import { FollowUpController } from "../src/modules/follow-ups/follow-up.controller.ts";
import { createFollowUpRouter } from "../src/modules/follow-ups/follow-up.routes.ts";
import { FollowUpService } from "../src/modules/follow-ups/follow-up.service.ts";
import { PrismaFollowUpWorkerRepository } from "../src/modules/follow-ups/follow-up-worker.repository.ts";
import { HttpError } from "../src/errors/http-error.ts";
import type { Authenticator } from "../src/auth/auth.middleware.ts";
import type { Request, Response } from "express";
import type { Prisma, PrismaClient } from "../src/generated/prisma/client.ts";
import type {
  FollowUpExecutionJob,
  FollowUpSendJob,
} from "../src/modules/follow-ups/follow-up-worker.repository.ts";
import type {
  FollowUpActor,
  FollowUpRecord,
  FollowUpRepository,
} from "../src/modules/follow-ups/follow-up.types.ts";

test("follow-up sequence validation enforces bounded steps and valid time zones", () => {
  const valid = followUpSequenceSchema.safeParse({
    name: "Standard follow-up",
    maxFollowUps: 2,
    steps: [{ delayMinutes: 2_880 }, { delayMinutes: 5_760 }],
    businessHours: { weekdays: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" },
    timeZoneOverride: "America/New_York",
  });
  assert.equal(valid.success, true);

  const tooMany = followUpSequenceSchema.safeParse({
    name: "Unbounded",
    maxFollowUps: 11,
    steps: Array.from({ length: 11 }, () => ({ delayMinutes: 15 })),
  });
  assert.equal(tooMany.success, false);

  const invalidZone = followUpSequenceSchema.safeParse({
    name: "Bad timezone",
    maxFollowUps: 1,
    steps: [{ delayMinutes: 15 }],
    timeZoneOverride: "Mars/Olympus",
  });
  assert.equal(invalidZone.success, false);
});

test("business-hours scheduling uses tenant local weekdays across DST", () => {
  const scheduled = scheduleAtBusinessTime(
    new Date("2026-03-08T06:45:00.000Z"),
    "America/New_York",
    { weekdays: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" },
  );
  assert.equal(scheduled.toISOString(), "2026-03-09T13:00:00.000Z");
});

test("a drafted follow-up is not sent until approval is synchronized", async () => {
  const now = new Date("2026-01-01T00:00:00.000Z");
  const draftJob: FollowUpExecutionJob = {
    id: "followup-id",
    tenantId: "tenant-id",
    conversationId: "conversation-id",
    sequenceId: "sequence-id",
    sequenceVersion: 1,
    step: 1,
    draftVersionId: null,
    outboundMessageId: null,
    sourceOutboundMessageId: "previous-outbound-id",
    scheduledFor: now,
    actor: { tenantId: "tenant-id", membershipId: "membership-id", userId: "user-id" },
    previousOutbound: {
      subject: "Previous subject",
      bodyText: "Previous approved email",
      submittedAt: now,
    },
  };
  const sendJob: FollowUpSendJob = {
    id: draftJob.id,
    tenantId: draftJob.tenantId,
    sequenceId: draftJob.sequenceId,
    conversationId: draftJob.conversationId,
    outboundMessageId: "follow-up-outbound",
    actor: draftJob.actor,
  };
  let pendingDraft: FollowUpExecutionJob | null = draftJob;
  let canSend = false;
  let generated = 0;
  let submittedForApproval = 0;
  let submittedDraftVersionId: string | null = null;
  let approvedDraftVersionId: string | null = null;
  let sent = 0;
  let completed = 0;
  const repository = {
    sweepInvalidPending: async () => 0,
    syncApprovals: async () => Number(approvedDraftVersionId !== null),
    claimDraftJob: async () => {
      const current = pendingDraft;
      pendingDraft = null;
      return current;
    },
    attachGeneratedDraft: async () => "follow-up-outbound",
    awaitApproval: async (_job: FollowUpExecutionJob, draftVersionId: string) => {
      submittedDraftVersionId = draftVersionId;
      return true;
    },
    failDraft: async () => undefined,
    claimSendJob: async () => {
      if (!canSend || !approvedDraftVersionId || approvedDraftVersionId !== submittedDraftVersionId) return null;
      canSend = false;
      return sendJob;
    },
    completeSend: async () => {
      completed += 1;
    },
    recordSendFailure: async () => {
      assert.fail("Expected no outbound failure.");
    },
  };
  const worker = new FollowUpWorker(
    repository,
    {
      createFollowUpDraft: async () => {
        generated += 1;
        return { status: "drafted", draft: { id: "draft-version-id" } };
      },
    },
    {
      submit: async () => {
        submittedForApproval += 1;
        approvedDraftVersionId = null;
        return {};
      },
    },
    {
      get: async () => ({ status: "approved" }),
      send: async () => {
        sent += 1;
        return { message: { status: "provider_submitted" }, alreadySubmitted: false };
      },
    },
    () => now,
    "test-follow-up-worker",
  );

  await worker.runOnce();
  assert.equal(generated, 1);
  assert.equal(submittedForApproval, 1);
  assert.equal(sent, 0);

  await worker.runOnce();
  assert.equal(sent, 0);

  approvedDraftVersionId = submittedDraftVersionId;
  canSend = true;
  await worker.runOnce();
  assert.equal(sent, 1);
  assert.equal(completed, 1);
});

const actor: FollowUpActor = {
  tenantId: "tenant-a",
  membershipId: "membership-a",
  userId: "user-a",
};

interface FollowUpState extends FollowUpRecord {
  tenantId: string;
  updatedAt: Date;
}

function makeRepositoryHarness(options: {
  tenantId?: string;
  beforeConditionalUpdate?: () => Promise<void>;
  forceConditionalUpdateCount?: number;
} = {}) {
  const state: FollowUpState = {
    id: "follow-up-id",
    tenantId: options.tenantId ?? actor.tenantId,
    conversationId: "conversation-id",
    leadId: "lead-id",
    sequenceId: "sequence-id",
    sequenceStep: 1,
    status: "scheduled",
    scheduledFor: new Date("2026-01-02T00:00:00.000Z"),
    draftVersionId: null,
    outboundMessageId: null,
    attemptCount: 0,
    cancellationReason: null,
    cancelledAt: null,
    sentAt: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  };
  const auditEvents: unknown[] = [];
  let forcedUpdateCount = options.forceConditionalUpdateCount;

  const matches = (where: Record<string, unknown>) => {
    if (where.id !== state.id || where.tenantId !== state.tenantId) return false;
    if (typeof where.status === "string" && where.status !== state.status) return false;
    if (where.scheduledFor instanceof Date && where.scheduledFor.getTime() !== state.scheduledFor.getTime()) return false;
    if (where.updatedAt instanceof Date && where.updatedAt.getTime() !== state.updatedAt.getTime()) return false;
    return true;
  };
  const transaction = {
    tenant: {
      findFirst: async () => ({ id: actor.tenantId }),
    },
    membership: {
      findFirst: async () => ({ id: actor.membershipId }),
    },
    followUp: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => (
        matches(where) ? { ...state } : null
      ),
      findFirstOrThrow: async () => ({ ...state }),
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Partial<FollowUpState>;
      }) => {
        if (options.beforeConditionalUpdate) await options.beforeConditionalUpdate();
        if (forcedUpdateCount !== undefined) {
          const count = forcedUpdateCount;
          forcedUpdateCount = undefined;
          return { count };
        }
        if (!matches(where)) return { count: 0 };
        Object.assign(state, data);
        return { count: 1 };
      },
    },
    approvalRequest: {
      updateMany: async () => ({ count: 0 }),
      findFirst: async () => null,
    },
    outboundMessage: {
      updateMany: async () => ({ count: 0 }),
      findFirst: async () => null,
    },
    auditLog: {
      create: async ({ data }: { data: unknown }) => {
        auditEvents.push(data);
        return {};
      },
    },
  };
  const prisma = {
    $transaction: async <T>(callback: (tx: typeof transaction) => Promise<T>) => callback(transaction),
  } as unknown as PrismaClient;
  return {
    repository: new PrismaFollowUpRepository(prisma),
    state,
    auditEvents,
  };
}

function twoReaderBarrier() {
  let arrivals = 0;
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return async () => {
    arrivals += 1;
    if (arrivals === 2) release?.();
    await gate;
  };
}

async function settledStatuses(results: PromiseSettledResult<unknown>[]) {
  return results.map((result) => {
    if (result.status === "fulfilled") return "fulfilled";
    return result.reason instanceof HttpError ? result.reason.statusCode : "rejected";
  });
}

test("concurrent cancellations commit one transition and audit only the winner", async () => {
  const barrier = twoReaderBarrier();
  const { repository, state, auditEvents } = makeRepositoryHarness({
    beforeConditionalUpdate: barrier,
  });
  const now = new Date("2026-01-01T12:00:00.000Z");
  const results = await Promise.allSettled([
    repository.cancel(actor, state.id, now),
    repository.cancel(actor, state.id, now),
  ]);
  assert.deepEqual((await settledStatuses(results)).sort(), [409, "fulfilled"]);
  assert.equal(state.status, "cancelled");
  assert.equal(auditEvents.length, 1);
});

test("concurrent reschedules use compare-and-set and audit only the winner", async () => {
  const barrier = twoReaderBarrier();
  const { repository, state, auditEvents } = makeRepositoryHarness({
    beforeConditionalUpdate: barrier,
  });
  const results = await Promise.allSettled([
    repository.reschedule(actor, state.id, new Date("2026-01-03T00:00:00.000Z"), new Date("2026-01-01T12:00:00.000Z")),
    repository.reschedule(actor, state.id, new Date("2026-01-04T00:00:00.000Z"), new Date("2026-01-01T12:00:00.000Z")),
  ]);
  assert.deepEqual((await settledStatuses(results)).sort(), [409, "fulfilled"]);
  assert.ok(
    ["2026-01-03T00:00:00.000Z", "2026-01-04T00:00:00.000Z"].includes(state.scheduledFor.toISOString()),
  );
  assert.equal(auditEvents.length, 1);
});

test("a cancellation and reschedule race cannot overwrite the winning state", async () => {
  const barrier = twoReaderBarrier();
  const { repository, state, auditEvents } = makeRepositoryHarness({
    beforeConditionalUpdate: barrier,
  });
  const results = await Promise.allSettled([
    repository.cancel(actor, state.id, new Date("2026-01-01T12:00:00.000Z")),
    repository.reschedule(actor, state.id, new Date("2026-01-03T00:00:00.000Z"), new Date("2026-01-01T12:00:00.000Z")),
  ]);
  assert.deepEqual((await settledStatuses(results)).sort(), [409, "fulfilled"]);
  assert.equal(auditEvents.length, 1);
  assert.ok(
    state.status === "cancelled" ||
    (state.status === "scheduled" && state.scheduledFor.toISOString() === "2026-01-03T00:00:00.000Z"),
  );
});

test("zero-row conditional updates conflict and produce no success audit", async () => {
  const { repository, state, auditEvents } = makeRepositoryHarness({
    forceConditionalUpdateCount: 0,
  });
  await assert.rejects(
    repository.cancel(actor, state.id, new Date("2026-01-01T12:00:00.000Z")),
    (error: unknown) => error instanceof HttpError && error.statusCode === 409,
  );
  assert.equal(state.status, "scheduled");
  assert.equal(auditEvents.length, 0);
});

test("a missing or foreign-tenant follow-up is never cancelled", async () => {
  const { repository, auditEvents } = makeRepositoryHarness({ tenantId: "tenant-b" });
  assert.equal(await repository.cancel(actor, "follow-up-id", new Date()), null);
  assert.equal(auditEvents.length, 0);
});

test("follow-up handlers require authentication context and use only the selected tenant", async () => {
  const calls: string[] = [];
  const repository = {
    updateTenantTimeZone: async () => "UTC",
    createSequence: async () => { throw new Error("Not used in this test."); },
    listSequences: async () => ({ items: [], pagination: { page: 1, limit: 25, total: 0, totalPages: 0 } }),
    getSequence: async () => null,
    updateSequence: async () => null,
    setSequenceActive: async () => null,
    deleteSequence: async () => false,
    listFollowUps: async (tenantId: string) => {
      calls.push(tenantId);
      return { items: [], pagination: { page: 1, limit: 25, total: 0, totalPages: 0 } };
    },
    listConversationFollowUps: async () => ({ items: [], pagination: { page: 1, limit: 25, total: 0, totalPages: 0 } }),
    listHistory: async () => ({ items: [], pagination: { page: 1, limit: 25, total: 0, totalPages: 0 } }),
    cancel: async () => null,
    reschedule: async () => null,
  } satisfies FollowUpRepository;
  const service = new FollowUpService(repository);
  const controller = new FollowUpController(service);
  const response = {
    status() { return this; },
    json() { return this; },
  } as unknown as Response;
  let unauthenticated: unknown;
  await controller.scheduled(
    { query: {} } as unknown as Request,
    response,
    (error?: unknown) => { unauthenticated = error; },
  );
  assert.ok(unauthenticated instanceof HttpError);
  assert.equal((unauthenticated as HttpError).statusCode, 401);

  await controller.scheduled(
    {
      query: {},
      authContext: { userId: "user-a" },
      tenantContext: { tenantId: "tenant-a", membershipId: "membership-a" },
    } as unknown as Request,
    response,
    () => assert.fail("Expected no controller error."),
  );
  assert.deepEqual(calls, ["tenant-a"]);

  const router = createFollowUpRouter({} as unknown as Authenticator, service);
  const routeStack = (router as unknown as {
    stack: Array<{ route?: { stack: unknown[] } }>;
  }).stack;
  assert.equal(routeStack.filter((layer) => !layer.route).length, 2);
  assert.ok(routeStack.filter((layer) => layer.route).every((layer) => layer.route!.stack.length === 2));
});

test("a customer reply cancellation updates only matching tenant follow-ups and audits the reason", async () => {
  let cancellationFilter: unknown;
  const auditEvents: unknown[] = [];
  const transaction = {
    followUp: {
      findMany: async ({ where }: { where: unknown }) => {
        cancellationFilter = where;
        return [{ id: "follow-up-id", conversationId: "conversation-id", outboundMessageId: null }];
      },
      updateMany: async () => ({ count: 1 }),
    },
    approvalRequest: { updateMany: async () => ({ count: 0 }) },
    outboundMessage: { updateMany: async () => ({ count: 0 }) },
    auditLog: {
      create: async ({ data }: { data: unknown }) => {
        auditEvents.push(data);
        return {};
      },
    },
  } as unknown as Prisma.TransactionClient;
  assert.equal(
    await cancelPendingFollowUps(
      transaction,
      actor.tenantId,
      new Date("2026-01-01T12:00:00.000Z"),
      "customer_replied",
      { conversationId: "conversation-id" },
    ),
    1,
  );
  assert.deepEqual(cancellationFilter, {
    tenantId: actor.tenantId,
    conversationId: "conversation-id",
    status: { in: ["scheduled", "queued", "processing", "awaiting_approval", "retry_pending"] },
  });
  assert.equal(auditEvents.length, 1);
});

test("follow-up draft generation retries are bounded and then fail", async () => {
  const updates: Array<Record<string, unknown>> = [];
  const transaction = {
    followUp: {
      findFirst: async () => ({ attemptCount: 1 }),
      updateMany: async ({ data }: { data: Record<string, unknown> }) => {
        updates.push(data);
        return { count: 1 };
      },
    },
    auditLog: { create: async () => ({}) },
  };
  const repository = new PrismaFollowUpWorkerRepository({
    $transaction: async <T>(callback: (tx: typeof transaction) => Promise<T>) => callback(transaction),
  } as unknown as PrismaClient, "test-worker");
  const job = {
    id: "follow-up-id",
    tenantId: actor.tenantId,
    conversationId: "conversation-id",
    sequenceId: "sequence-id",
    sequenceVersion: 1,
    step: 1,
    draftVersionId: null,
    outboundMessageId: null,
    sourceOutboundMessageId: "source-message",
    scheduledFor: new Date(),
    actor,
    previousOutbound: { subject: "subject", bodyText: "body", submittedAt: new Date() },
  } satisfies FollowUpExecutionJob;
  await repository.failDraft(job, "draft_failed", new Date("2026-01-01T12:00:00.000Z"));
  assert.equal(updates[0]?.status, "scheduled");

  transaction.followUp.findFirst = async () => ({ attemptCount: 3 });
  await repository.failDraft(job, "draft_failed", new Date("2026-01-01T12:00:00.000Z"));
  assert.equal(updates[1]?.status, "failed");
});

function makeClaimDraftHarness(options: {
  paused?: boolean;
  humanTakeover?: boolean;
  suppressed?: boolean;
} = {}) {
  const state = { status: "scheduled", scheduledFor: new Date("2026-01-02T00:00:00.000Z") };
  const auditEvents: unknown[] = [];
  let updateCount = 0;
  const transaction = {
    $queryRaw: async () => [{ id: "follow-up-id" }],
    followUp: {
      updateMany: async ({ data }: { data: Record<string, unknown> }) => {
        updateCount += 1;
        Object.assign(state, data);
        return { count: 1 };
      },
      findFirst: async () => ({
        id: "follow-up-id",
        tenantId: actor.tenantId,
        conversationId: "conversation-id",
        sequenceId: "sequence-id",
        sequenceVersion: 1,
        sequenceStep: 1,
        draftVersionId: null,
        outboundMessageId: null,
        sourceOutboundMessageId: "source-outbound-id",
        scheduledFor: state.scheduledFor,
        attemptCount: 1,
        sequence: {
          active: true,
          version: 1,
          maxFollowUps: 2,
          conditions: null,
          createdBy: { id: actor.membershipId, userId: actor.userId, status: "active" },
        },
        sourceOutboundMessage: {
          status: "provider_submitted",
          submittedAt: new Date("2026-01-01T00:00:00.000Z"),
          recipientEmailNormalized: "person@example.test",
          draftVersion: { subject: "subject", bodyText: "body" },
        },
        conversation: {
          status: "open",
          intent: "neutral",
          humanTakeover: options.humanTakeover ?? false,
          humanTakeovers: options.humanTakeover ? [{ id: "takeover-id" }] : [],
          lastInboundAt: null,
          lead: { id: "lead-id", status: "contacted", deletedAt: null },
          emailAccount: { id: "account-id", status: "connected" },
          emailMessages: [],
          tenant: {
            status: "active",
            systemControl: {
              state: "running",
              sendingPaused: options.paused ?? false,
            },
          },
        },
      }),
    },
    suppressionEntry: {
      findFirst: async () => options.suppressed ? { id: "suppression-id" } : null,
    },
    auditLog: {
      create: async ({ data }: { data: unknown }) => {
        auditEvents.push(data);
        return {};
      },
    },
  };
  const prisma = {
    $transaction: async <T>(callback: (tx: typeof transaction) => Promise<T>) => callback(transaction),
  } as unknown as PrismaClient;
  return {
    repository: new PrismaFollowUpWorkerRepository(prisma, "test-worker"),
    state,
    auditEvents,
    get updateCount() { return updateCount; },
  };
}

test("suppressed recipients and active human takeovers cancel before draft generation", async () => {
  for (const options of [{ suppressed: true }, { humanTakeover: true }]) {
    const harness = makeClaimDraftHarness(options);
    assert.equal(await harness.repository.claimDraftJob(new Date("2026-01-01T12:00:00.000Z")), null);
    assert.equal(harness.state.status, "cancelled");
    assert.equal(harness.auditEvents.length, 1);
  }
});

test("global pause defers a due follow-up instead of generating or sending", async () => {
  const harness = makeClaimDraftHarness({ paused: true });
  assert.equal(await harness.repository.claimDraftJob(new Date("2026-01-01T12:00:00.000Z")), null);
  assert.equal(harness.state.status, "scheduled");
  assert.equal(harness.updateCount, 2);
  assert.equal(harness.auditEvents.length, 0);
});
