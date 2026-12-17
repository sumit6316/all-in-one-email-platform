import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { HttpError } from "../src/errors/http-error.ts";
import { ConversationAssignmentService } from "../src/modules/conversations/conversation-assignment.service.ts";
import { ConversationQueryService } from "../src/modules/conversations/conversation-query.service.ts";
import { ConversationService } from "../src/modules/conversations/conversation.service.ts";
import { ConversationTakeoverService } from "../src/modules/conversations/conversation-takeover.service.ts";
import {
  conversationListQuerySchema,
} from "../src/modules/conversations/conversation.validation.ts";
import type {
  ConversationContext,
  ConversationDetailsRecord,
  ConversationInboxRecord,
  ConversationListQuery,
  ConversationMessageRecord,
  ConversationRepository,
  ConversationStatus,
  ConversationWriteResult,
} from "../src/modules/conversations/conversation.types.ts";

const TENANT_A = randomUUID();
const TENANT_B = randomUUID();
const CONVERSATION_ID = randomUUID();
const MEMBER_ID = randomUUID();
const CONTEXT: ConversationContext = {
  tenantId: TENANT_A,
  membershipId: MEMBER_ID,
  userId: randomUUID(),
};

function inboxRecord(overrides: Partial<ConversationInboxRecord> = {}): ConversationInboxRecord {
  const createdAt = new Date("2026-03-01T10:00:00.000Z");
  return {
    id: CONVERSATION_ID,
    leadId: null,
    subject: "A subject",
    status: "open",
    reviewStatus: "needs_review",
    intent: "unknown",
    intentConfidence: null,
    urgency: "normal",
    reason: null,
    summary: null,
    suggestedReply: null,
    humanTakeover: false,
    lastInboundAt: null,
    createdAt,
    updatedAt: createdAt,
    lead: null,
    emailAccount: null,
    assignedMembershipId: null,
    assignedMembership: null,
    emailMessages: [],
    ...overrides,
  };
}

function messageRecord(overrides: Partial<ConversationMessageRecord> = {}): ConversationMessageRecord {
  return {
    id: randomUUID(),
    conversationId: CONVERSATION_ID,
    direction: "inbound",
    fromEmailNormalized: "person@example.com",
    toEmailNormalized: "support@example.com",
    subject: "A subject",
    bodyText: "Untrusted email body",
    status: "received",
    sentAt: null,
    receivedAt: new Date("2026-03-01T10:00:00.000Z"),
    createdAt: new Date("2026-03-01T10:00:00.000Z"),
    ...overrides,
  };
}

class MemoryConversationRepository implements ConversationRepository {
  readonly record = inboxRecord();
  readonly auditEvents: string[] = [];
  readonly messageRecords: ConversationMessageRecord[] = [];
  lastTenantId: string | null = null;
  lastQuery: ConversationListQuery | null = null;
  lastAllowedFrom: ConversationStatus[] = [];
  assignmentTargetExists = true;
  takeoverActive = false;
  private currentStatus: ConversationStatus = "open";

  async getRecentInbound(tenantId: string) {
    this.lastTenantId = tenantId;
    return tenantId === TENANT_A ? this.messageRecords : [];
  }

  async list(tenantId: string, query: ConversationListQuery) {
    this.lastTenantId = tenantId;
    this.lastQuery = query;
    return {
      conversations: tenantId === TENANT_A ? [this.record] : [],
      total: tenantId === TENANT_A ? 1 : 0,
    };
  }

  async getById(tenantId: string): Promise<ConversationDetailsRecord | null> {
    this.lastTenantId = tenantId;
    if (tenantId !== TENANT_A) return null;
    return {
      ...this.record,
      humanTakeovers: [],
      alerts: [],
    };
  }

  async getMessages(tenantId: string) {
    this.lastTenantId = tenantId;
    return tenantId === TENANT_A
      ? { messages: this.messageRecords, total: this.messageRecords.length }
      : null;
  }

  async getAlerts(tenantId: string): Promise<ConversationDetailsRecord["alerts"] | null> {
    this.lastTenantId = tenantId;
    return tenantId === TENANT_A ? [] : null;
  }

  async updateStatus(
    _context: ConversationContext,
    _conversationId: string,
    status: ConversationStatus,
    allowedFrom: ConversationStatus[],
  ): Promise<ConversationWriteResult<{ status: ConversationStatus }>> {
    this.lastAllowedFrom = allowedFrom;
    if (this.currentStatus === status) return { kind: "unchanged", value: { status } };
    if (!allowedFrom.includes(this.currentStatus)) return { kind: "invalidTransition" };
    this.currentStatus = status;
    this.auditEvents.push("conversation.status.changed");
    return { kind: "updated", value: { status } };
  }

  async updateAssignment(
    _context: ConversationContext,
    _conversationId: string,
    assignedMembershipId: string | null,
  ): Promise<ConversationWriteResult<{ assignedMembershipId: string | null }>> {
    if (assignedMembershipId && !this.assignmentTargetExists) return { kind: "invalidTarget" };
    this.auditEvents.push(assignedMembershipId ? "conversation.assigned" : "conversation.unassigned");
    return { kind: "updated", value: { assignedMembershipId } };
  }

  async startTakeover(): Promise<ConversationWriteResult<{ takeoverId: string }>> {
    if (this.takeoverActive) return { kind: "alreadyActive" };
    this.takeoverActive = true;
    this.auditEvents.push("conversation.human_takeover.started");
    return { kind: "updated", value: { takeoverId: randomUUID() } };
  }

  async endTakeover(): Promise<ConversationWriteResult<{ takeoverId: string }>> {
    if (!this.takeoverActive) return { kind: "notActive" };
    this.takeoverActive = false;
    this.auditEvents.push("conversation.human_takeover.ended");
    return { kind: "updated", value: { takeoverId: randomUUID() } };
  }
}

test("inbox query validation supplies stable defaults and rejects unsupported filters", () => {
  const parsed = conversationListQuerySchema.parse({});
  assert.equal(parsed.page, 1);
  assert.equal(parsed.limit, 50);
  assert.equal(parsed.sortBy, "updatedAt");
  assert.equal(parsed.sortOrder, "desc");
  assert.equal(conversationListQuerySchema.safeParse({ status: "archived" }).success, false);
  assert.equal(conversationListQuerySchema.safeParse({ tenantId: TENANT_B }).success, false);
});

test("inbox uses the trusted tenant, maps frontend-compatible pagination, and limits previews", async () => {
  const repository = new MemoryConversationRepository();
  repository.record.emailMessages = [
    messageRecord({ bodyText: "x".repeat(400) }),
  ];
  const service = new ConversationQueryService(repository);
  const query = conversationListQuerySchema.parse({ page: "2", limit: "10", q: "hello" });
  const page = await service.list(TENANT_A, query);

  assert.equal(repository.lastTenantId, TENANT_A);
  assert.equal(repository.lastQuery?.search, "hello");
  assert.equal(page.pagination.page, 2);
  assert.equal(page.pagination.total, 1);
  assert.equal(page.conversations[0]?.messages[0]?.body.length, 280);
});

test("conversation details, message history, and alerts are tenant-scoped", async () => {
  const repository = new MemoryConversationRepository();
  repository.messageRecords.push(messageRecord());
  const service = new ConversationQueryService(repository);

  assert.equal((await service.getById(TENANT_A, CONVERSATION_ID)).conversation.id, CONVERSATION_ID);
  assert.equal((await service.messages(TENANT_A, CONVERSATION_ID, 1, 10)).messages.length, 1);
  assert.deepEqual(await service.alerts(TENANT_A, CONVERSATION_ID), []);
  await assert.rejects(service.getById(TENANT_B, CONVERSATION_ID), (error: unknown) =>
    error instanceof HttpError && error.statusCode === 404,
  );
  await assert.rejects(service.messages(TENANT_B, CONVERSATION_ID, 1, 10), HttpError);
  await assert.rejects(service.alerts(TENANT_B, CONVERSATION_ID), HttpError);
});

test("recent inbound previews are tenant-scoped and limit message body length", async () => {
  const repository = new MemoryConversationRepository();
  repository.messageRecords.push(messageRecord({ bodyText: "x".repeat(400) }));
  const service = new ConversationQueryService(repository);
  assert.equal((await service.recentInbound(TENANT_A))[0]?.body.length, 280);
  assert.deepEqual(await service.recentInbound(TENANT_B), []);
});

test("status updates permit only the approved transition graph and are auditable", async () => {
  const repository = new MemoryConversationRepository();
  const service = new ConversationService(repository);
  assert.deepEqual(
    await service.updateStatus(CONTEXT, CONVERSATION_ID, "needs_review"),
    { conversationId: CONVERSATION_ID, status: "needs_review" },
  );
  assert.deepEqual(repository.lastAllowedFrom, ["open", "closed"]);
  assert.deepEqual(repository.auditEvents, ["conversation.status.changed"]);
});

test("assignment rejects inactive targets and supports audited unassignment", async () => {
  const repository = new MemoryConversationRepository();
  const service = new ConversationAssignmentService(repository);
  repository.assignmentTargetExists = false;
  await assert.rejects(service.assign(CONTEXT, CONVERSATION_ID, MEMBER_ID), (error: unknown) =>
    error instanceof HttpError && error.statusCode === 404,
  );
  repository.assignmentTargetExists = true;
  assert.deepEqual(await service.assign(CONTEXT, CONVERSATION_ID, null), {
    conversationId: CONVERSATION_ID,
    assignedMembershipId: null,
  });
  assert.deepEqual(repository.auditEvents, ["conversation.unassigned"]);
});

test("takeover is single-active, can be released, and records both audit actions", async () => {
  const repository = new MemoryConversationRepository();
  const service = new ConversationTakeoverService(repository);
  const results = await Promise.allSettled([
    service.start(CONTEXT, CONVERSATION_ID),
    service.start(CONTEXT, CONVERSATION_ID),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.filter((result) => result.status === "rejected").length, 1);
  assert.equal(repository.auditEvents.length, 1);
  assert.equal((await service.end(CONTEXT, CONVERSATION_ID)).active, false);
  await assert.rejects(service.end(CONTEXT, CONVERSATION_ID), (error: unknown) =>
    error instanceof HttpError && error.statusCode === 409,
  );
  assert.deepEqual(repository.auditEvents, [
    "conversation.human_takeover.started",
    "conversation.human_takeover.ended",
  ]);
});
