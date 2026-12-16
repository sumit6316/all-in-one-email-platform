import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { RulesExecutionService } from "../src/modules/rules/rules.execution.service.ts";
import type {
  AutomationEvent,
  AutomationRuleDecision,
  AutomationRuleRecord,
  ClaimedAutomationEvent,
  RulesExecutionRepository,
} from "../src/modules/rules/rules.execution.types.ts";
import {
  parseAutomationEvent,
  parseAutomationRuleConfiguration,
} from "../src/modules/rules/rules.execution.validation.ts";
import { matchesAutomationConditions } from "../src/modules/rules/rules.execution.conditions.ts";

const TENANT_ID = randomUUID();
const OTHER_TENANT_ID = randomUUID();
const MESSAGE_ID = randomUUID();
const CONVERSATION_ID = randomUUID();
const EVENT_ID = randomUUID();
const NOW = new Date("2026-12-16T12:00:00.000Z");

function inboundPayload(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    type: "inbound_message.received",
    tenantId: TENANT_ID,
    sourceEventId: MESSAGE_ID,
    messageId: MESSAGE_ID,
    conversationId: CONVERSATION_ID,
    occurredAt: "2026-12-16T12:00:00.000Z",
    message: {
      receivedAt: "2026-12-16T12:00:00.000Z",
      hasSubject: true,
    },
    conversation: { hasLead: true },
    ...overrides,
  };
}

function aiPayload(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    type: "ai_intelligence.completed",
    tenantId: TENANT_ID,
    sourceEventId: EVENT_ID,
    analysisId: EVENT_ID,
    messageId: MESSAGE_ID,
    conversationId: CONVERSATION_ID,
    occurredAt: "2026-12-16T12:00:00.000Z",
    messageReceivedAt: "2026-12-16T12:00:00.000Z",
    analysis: {
      intent: "angry_legal",
      urgency: "critical",
      confidence: 0.98,
      escalationRequired: true,
      fallback: false,
    },
    ...overrides,
  };
}

function aiRule(overrides: Partial<AutomationRuleRecord> = {}): AutomationRuleRecord {
  return {
    id: randomUUID(),
    tenantId: TENANT_ID,
    name: "Escalate legal messages",
    status: "active",
    triggerType: "ai_intelligence.completed",
    conditions: {
      version: 1,
      all: [
        { field: "analysis.intent", operator: "equals", value: "angry_legal" },
      ],
    },
    actions: {
      version: 1,
      actions: [{ type: "create_review_alert" }],
    },
    version: 1,
    updatedAt: NOW,
    ...overrides,
  };
}

function claim(overrides: Partial<ClaimedAutomationEvent> = {}): ClaimedAutomationEvent {
  return {
    id: randomUUID(),
    tenantId: TENANT_ID,
    triggerType: "ai_intelligence.completed",
    sourceEventId: EVENT_ID,
    payload: aiPayload(),
    attempts: 1,
    workerId: "",
    ...overrides,
  };
}

class MemoryRulesExecutionRepository implements RulesExecutionRepository {
  readonly events: ClaimedAutomationEvent[];
  readonly rules: AutomationRuleRecord[];
  snapshotRules: AutomationRuleRecord[] | null = null;
  readonly executions = new Map<string, {
    status: string;
    attempts: number;
    ruleVersion: number;
  }>();
  readonly audit: Array<{ status: string; tenantId: string }> = [];
  readonly retryAfter = new Map<string, Date>();
  alertCount = 0;
  failAction = false;
  failAfterAlert = false;
  private readonly locks = new Map<string, Promise<void>>();

  constructor(events: ClaimedAutomationEvent[], rules: AutomationRuleRecord[]) {
    this.events = events;
    this.rules = rules;
  }

  async claimNextEvent(workerId: string, now: Date): Promise<ClaimedAutomationEvent | null> {
    const event = this.events.find((item) =>
      item.workerId === "" &&
      (!this.retryAfter.has(item.id) || this.retryAfter.get(item.id)! <= now)
    );
    if (!event) return null;
    event.workerId = workerId;
    event.attempts += 1;
    return { ...event };
  }

  async listActiveRules(tenantId: string, triggerType: "ai_intelligence.completed" | "inbound_message.received") {
    return (this.snapshotRules ?? this.rules).filter((rule) =>
      rule.tenantId === tenantId &&
      rule.triggerType === triggerType &&
      rule.status === "active"
    );
  }

  async recordRuleDecision(input: {
    claim: ClaimedAutomationEvent;
    event: AutomationEvent;
    rule: AutomationRuleRecord;
    decision: AutomationRuleDecision;
  }): Promise<void> {
    await this.withLock(this.executionKey(input.claim, input.rule), async () => {
      const key = this.executionKey(input.claim, input.rule);
      if (this.isFinal(this.executions.get(key)?.status)) return;
      this.executions.set(key, {
        status: input.decision.status,
        attempts: (this.executions.get(key)?.attempts ?? 0) + 1,
        ruleVersion: input.rule.version,
      });
      this.audit.push({ status: input.decision.status, tenantId: input.claim.tenantId });
    });
  }

  async executeRule(input: {
    claim: ClaimedAutomationEvent;
    event: AutomationEvent;
    rule: AutomationRuleRecord;
    action: { type: "create_review_alert" };
  }): Promise<void> {
    await this.withLock(this.executionKey(input.claim, input.rule), async () => {
      const key = this.executionKey(input.claim, input.rule);
      const existing = this.executions.get(key);
      if (this.isFinal(existing?.status)) return;
      const currentRule = this.rules.find((rule) => rule.id === input.rule.id);
      if (!currentRule || currentRule.version !== input.rule.version) {
        this.executions.set(key, {
          status: "blocked",
          attempts: (existing?.attempts ?? 0) + 1,
          ruleVersion: input.rule.version,
        });
        this.audit.push({ status: "blocked", tenantId: input.claim.tenantId });
        return;
      }
      if (this.failAction) {
        const before = this.alertCount;
        try {
          this.alertCount += 1;
          if (this.failAfterAlert) throw new Error("test database failure");
        } catch (error) {
          this.alertCount = before;
          throw error;
        }
      } else {
        this.alertCount += 1;
      }
      this.executions.set(key, {
        status: "succeeded",
        attempts: (existing?.attempts ?? 0) + 1,
        ruleVersion: input.rule.version,
      });
      this.audit.push({ status: "succeeded", tenantId: input.claim.tenantId });
    });
  }

  async recordRuleFailure(input: {
    claim: ClaimedAutomationEvent;
    event: AutomationEvent;
    rule: AutomationRuleRecord;
  }): Promise<boolean> {
    const key = this.executionKey(input.claim, input.rule);
    const previous = this.executions.get(key);
    const attempts = (previous?.attempts ?? 0) + 1;
    this.executions.set(key, {
      status: "failed",
      attempts,
      ruleVersion: input.rule.version,
    });
    this.audit.push({ status: "failed", tenantId: input.claim.tenantId });
    return attempts < 3;
  }

  async completeEvent(event: ClaimedAutomationEvent): Promise<void> {
    const found = this.events.find((item) => item.id === event.id);
    if (found) found.workerId = "completed";
  }

  async retryEvent(event: ClaimedAutomationEvent, _safeErrorCode: string, now: Date): Promise<void> {
    const found = this.events.find((item) => item.id === event.id);
    if (found && found.attempts < 3) {
      found.workerId = "";
      this.retryAfter.set(found.id, new Date(now.getTime() + 1_000));
    }
    else if (found) found.workerId = "failed";
  }

  async failEvent(event: ClaimedAutomationEvent): Promise<void> {
    const found = this.events.find((item) => item.id === event.id);
    if (found) found.workerId = "failed";
  }

  private executionKey(
    event: ClaimedAutomationEvent,
    rule: AutomationRuleRecord,
  ): string {
    return `${event.tenantId}:${event.id}:${rule.id}`;
  }

  private isFinal(status: string | undefined): boolean {
    return status === "succeeded" || status === "skipped" || status === "blocked";
  }

  private async withLock(key: string, callback: () => Promise<void>): Promise<void> {
    const previous = this.locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => { release = resolve; });
    this.locks.set(key, current);
    await previous;
    try {
      await callback();
    } finally {
      release();
      if (this.locks.get(key) === current) this.locks.delete(key);
    }
  }
}

test("registered triggers validate their versioned, tenant-scoped payloads", () => {
  const inbound = parseAutomationEvent(
    "inbound_message.received",
    TENANT_ID,
    MESSAGE_ID,
    inboundPayload(),
  );
  const analysis = parseAutomationEvent(
    "ai_intelligence.completed",
    TENANT_ID,
    EVENT_ID,
    aiPayload(),
  );

  assert.equal(inbound.type, "inbound_message.received");
  assert.equal(analysis.type, "ai_intelligence.completed");
});

test("trigger validation rejects unknown triggers, mismatched tenant/event IDs, and extra fields", () => {
  assert.throws(() =>
    parseAutomationEvent("outbound.email.sent", TENANT_ID, EVENT_ID, inboundPayload()),
  );
  assert.throws(() =>
    parseAutomationEvent(
      "inbound_message.received",
      TENANT_ID,
      MESSAGE_ID,
      inboundPayload({ tenantId: randomUUID() }),
    ),
  );
  assert.throws(() =>
    parseAutomationEvent(
      "inbound_message.received",
      TENANT_ID,
      MESSAGE_ID,
      inboundPayload({ executable: "process.exit()" }),
    ),
  );
  assert.throws(() =>
    parseAutomationEvent(
      "ai_intelligence.completed",
      TENANT_ID,
      EVENT_ID,
      aiPayload({ analysisId: randomUUID() }),
    ),
  );
});

test("condition schemas are trigger-specific, strict, and deterministic", () => {
  const config = parseAutomationRuleConfiguration("ai_intelligence.completed", {
    version: 1,
    all: [
      { field: "analysis.intent", operator: "equals", value: "angry_legal" },
      { field: "analysis.confidence", operator: "gte", value: 0.9 },
      { field: "analysis.escalationRequired", operator: "equals", value: true },
    ],
  }, {
    version: 1,
    actions: [{ type: "create_review_alert" }],
  });
  const event = parseAutomationEvent(
    "ai_intelligence.completed",
    TENANT_ID,
    EVENT_ID,
    aiPayload(),
  );

  assert.equal(matchesAutomationConditions(event, config.conditions), true);
  assert.equal(
    matchesAutomationConditions(event, {
      version: 1,
      all: [
        { field: "analysis.intent", operator: "equals", value: "meeting_request" },
      ],
    }),
    false,
  );
});

test("conditions reject unsupported fields/operators and actions reject unregistered types", () => {
  assert.throws(() =>
    parseAutomationRuleConfiguration("inbound_message.received", {
      version: 1,
      all: [{ field: "message.body", operator: "contains", value: "hello" }],
    }, {
      version: 1,
      actions: [{ type: "create_review_alert" }],
    }),
  );
  assert.throws(() =>
    parseAutomationRuleConfiguration("ai_intelligence.completed", {
      version: 1,
      all: [{ field: "analysis.confidence", operator: "equals", value: "high" }],
    }, {
      version: 1,
      actions: [{ type: "create_review_alert" }],
    }),
  );
  assert.throws(() =>
    parseAutomationRuleConfiguration("ai_intelligence.completed", {
      version: 1,
      all: [{ field: "analysis.intent", operator: "equals", value: "angry_legal" }],
    }, {
      version: 1,
      actions: [{ type: "send_email" }],
    }),
  );
});

test("inbound conditions can inspect only registered metadata fields", () => {
  const config = parseAutomationRuleConfiguration("inbound_message.received", {
    version: 1,
    all: [
      { field: "message.hasSubject", operator: "equals", value: true },
      { field: "conversation.hasLead", operator: "equals", value: true },
    ],
  }, {
    version: 1,
    actions: [{ type: "create_review_alert" }],
  });
  const event = parseAutomationEvent(
    "inbound_message.received",
    TENANT_ID,
    MESSAGE_ID,
    inboundPayload(),
  );

  assert.equal(matchesAutomationConditions(event, config.conditions), true);
});

test("rule execution is tenant-scoped and records execution history and audit outcomes", async () => {
  const event = claim();
  const repository = new MemoryRulesExecutionRepository(
    [event],
    [
      aiRule(),
      aiRule({ tenantId: OTHER_TENANT_ID }),
    ],
  );
  const service = new RulesExecutionService(repository, () => NOW);

  await service.runBatch("worker-a");

  assert.equal(repository.alertCount, 1);
  assert.equal(repository.executions.size, 1);
  assert.equal([...repository.executions.values()][0]?.status, "succeeded");
  assert.deepEqual(repository.audit.map((entry) => entry.tenantId), [TENANT_ID]);
});

test("duplicate and concurrent deliveries execute a rule only once", async () => {
  const event = claim();
  const repository = new MemoryRulesExecutionRepository([event], [aiRule()]);
  const service = new RulesExecutionService(repository, () => NOW);
  const claimed = { ...event, workerId: "worker-a" };

  await Promise.all([
    service.processClaimedEvent(claimed),
    service.processClaimedEvent(claimed),
  ]);
  await service.processClaimedEvent(claimed);

  assert.equal(repository.alertCount, 1);
  assert.equal(repository.executions.size, 1);
});

test("a stale rule version is blocked without applying its action", async () => {
  const event = claim();
  const initialRule = aiRule({ version: 1 });
  const repository = new MemoryRulesExecutionRepository([event], [aiRule({ version: 2 })]);
  repository.snapshotRules = [initialRule];
  const service = new RulesExecutionService(repository, () => NOW);

  await service.processClaimedEvent({ ...event, workerId: "worker-a" });

  assert.equal(repository.alertCount, 0);
  assert.equal([...repository.executions.values()][0]?.status, "blocked");
  assert.equal([...repository.executions.values()][0]?.ruleVersion, initialRule.version);
});

test("failed actions roll back their side effect and retry without duplicating successful executions", async () => {
  const event = claim();
  const repository = new MemoryRulesExecutionRepository([event], [aiRule()]);
  repository.failAction = true;
  repository.failAfterAlert = true;
  let now = NOW;
  const service = new RulesExecutionService(repository, () => now);

  await service.runBatch("worker-a");
  assert.equal(repository.alertCount, 0);
  assert.equal([...repository.executions.values()][0]?.status, "failed");
  assert.equal(repository.events[0]?.workerId, "");
  assert.ok(repository.audit.some((entry) => entry.status === "failed"));

  now = new Date(NOW.getTime() + 2_000);
  repository.failAction = false;
  await service.runBatch("worker-a");

  assert.equal(repository.alertCount, 1);
  assert.equal([...repository.executions.values()][0]?.status, "succeeded");
  assert.ok(repository.audit.some((entry) => entry.status === "succeeded"));
});

test("malformed events are terminally rejected", async () => {
  const event = claim({ payload: aiPayload({ type: "unsupported" }) });
  const repository = new MemoryRulesExecutionRepository([event], [aiRule()]);
  const service = new RulesExecutionService(repository, () => NOW);

  await service.runBatch("worker-a");

  assert.equal(repository.alertCount, 0);
  assert.equal(repository.events[0]?.workerId, "failed");
});
