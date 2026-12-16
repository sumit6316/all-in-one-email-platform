import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { before, test } from "node:test";
import express from "express";
import type { Authenticator } from "../src/auth/auth.middleware.ts";
import type { KnowledgeSourceDetails } from "../src/modules/knowledge-base/knowledge-base.types.ts";
import type {
  PreparedKnowledgeRevision,
  PreparedKnowledgeWrite,
} from "../src/modules/knowledge-base/knowledge-base.types.ts";
import type {
  AgentRules,
  CompanyFact,
  IntentRule,
  IntentRuleIntent,
  RulesActor,
  RulesApprovalService,
  RulesFactSnapshot,
  RulesKnowledgeService,
  RulesRepository,
  RulesSnapshot,
} from "../src/modules/rules/rules.types.ts";
import type { AgentRulesInput } from "../src/modules/rules/rules.validation.ts";
import { RulesService } from "../src/modules/rules/rules.service.ts";
import { HttpError } from "../src/errors/http-error.ts";

process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "silent";
process.env.DATABASE_URL ??= "postgresql://test:test@localhost/test";
process.env.DIRECT_URL ??= "postgresql://test:test@localhost/test";
process.env.JWT_ACCESS_SECRET ??= randomUUID() + randomUUID();

const TENANT_A = randomUUID();
const TENANT_B = randomUUID();
const USER_ID = randomUUID();
const SESSION_ID = randomUUID();
const MEMBER_ID = randomUUID();
const NOW = new Date("2026-12-16T12:00:00.000Z");
const INTENTS: IntentRuleIntent[] = [
  "interested",
  "meeting_request",
  "pricing_question",
  "faq",
  "objection",
  "not_now",
  "unsubscribe",
  "bounce",
  "wrong_person",
  "neutral",
  "angry_legal",
  "unknown",
];

const baselineRules: IntentRule[] = INTENTS.map((intent) => ({
  intent,
  label: intent,
  description: `${intent} intent rule`,
  mode: intent === "angry_legal" || intent === "unknown"
    ? "human_escalation_required"
    : "human_approval",
  locked: intent === "angry_legal" || intent === "unknown",
  ...(intent === "angry_legal"
    ? { reason: "Safety lock: legal/compliance risk requires human escalation. AI auto-send is never allowed." }
    : intent === "unknown"
      ? { reason: "Safety lock: unknown intent requires human review/escalation before any action." }
      : {}),
}));

function actor(tenantId = TENANT_A, permissions: string[] = []): RulesActor {
  return {
    tenantId,
    membershipId: MEMBER_ID,
    userId: USER_ID,
    permissions,
  };
}

function defaultAgentRules(updatedAt: string): AgentRules {
  return {
    companyFacts: [],
    intentRules: baselineRules.map((rule) => ({ ...rule })),
    updatedAt,
  };
}

function updatedRules(
  updatedAt: string,
  overrides: Partial<AgentRules> = {},
): AgentRulesInput {
  return {
    ...defaultAgentRules(updatedAt),
    ...overrides,
  } as AgentRulesInput;
}

function detailFromFact(fact: RulesFactSnapshot): KnowledgeSourceDetails {
  return {
    id: fact.id,
    title: fact.title,
    category: fact.category,
    sourceType: "manual",
    sourceUrl: null,
    currentVersion: fact.currentVersion,
    approvalStatus: fact.approvalStatus,
    approved: fact.approved,
    createdAt: fact.updatedAt,
    updatedAt: fact.updatedAt,
    content: fact.content,
    revisions: [],
  };
}

class MemoryRulesRepository implements RulesRepository {
  private readonly tenants = new Map<string, {
    createdAt: string;
    updatedAt: string;
    intentRules: IntentRule[];
    facts: RulesFactSnapshot[];
  }>();
  readonly audits: Array<{ tenantId: string; event: string }> = [];
  readonly knowledgeAudits: Array<{ tenantId: string; event: string }> = [];
  transactionActive = false;
  private lock: Promise<void> = Promise.resolve();

  constructor() {
    this.tenants.set(TENANT_A, {
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      intentRules: baselineRules.map((rule) => ({ ...rule })),
      facts: [],
    });
    this.tenants.set(TENANT_B, {
      createdAt: "2026-02-01T00:00:00.000Z",
      updatedAt: "2026-02-01T00:00:00.000Z",
      intentRules: baselineRules.map((rule) => ({ ...rule })),
      facts: [],
    });
  }

  async getSnapshot(tenantId: string): Promise<RulesSnapshot> {
    const state = this.tenants.get(tenantId);
    if (!state) throw new HttpError(403, "An active tenant is required.");
    return {
      rules: {
        companyFacts: state.facts.map(({ currentVersion: _v, approvalStatus: _s, ...fact }) => ({ ...fact })),
        intentRules: state.intentRules.map((rule) => ({ ...rule })),
        updatedAt: state.updatedAt,
      },
      facts: state.facts.map((fact) => ({ ...fact })),
    };
  }

  async updateConfiguration(
    actorContext: RulesActor,
    intentRules: IntentRule[],
    expectedUpdatedAt: string,
    now: Date,
    applyKnowledge: Parameters<RulesRepository["updateConfiguration"]>[4],
  ): Promise<AgentRules> {
    const previous = this.lock;
    let release!: () => void;
    this.lock = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    const stateBackup = new Map([...this.tenants].map(([tenantId, state]) => [
      tenantId,
      {
        ...state,
        intentRules: state.intentRules.map((rule) => ({ ...rule })),
        facts: state.facts.map((fact) => ({ ...fact })),
      },
    ]));
    const auditCount = this.audits.length;
    const knowledgeAuditCount = this.knowledgeAudits.length;
    try {
      const state = this.tenants.get(actorContext.tenantId);
      if (!state) throw new HttpError(403, "An active tenant is required.");
      if (state.updatedAt !== expectedUpdatedAt) {
        throw new HttpError(409, "Agent rules changed; reload them before updating.");
      }
      const snapshot = await this.getSnapshot(actorContext.tenantId);
      const transactionTime = new Date(Math.max(
        now.getTime(),
        new Date(snapshot.rules.updatedAt).getTime() + 1,
      ));
      this.transactionActive = true;
      state.intentRules = intentRules.map((rule) => ({ ...rule }));
      state.updatedAt = transactionTime.toISOString();
      await applyKnowledge(undefined, snapshot, transactionTime);
      const latest = Math.max(
        transactionTime.getTime(),
        ...state.facts.map((fact) => new Date(fact.updatedAt).getTime()),
      );
      state.updatedAt = new Date(latest).toISOString();
      this.audits.push({
        tenantId: actorContext.tenantId,
        event: "rules.intent_configuration.updated",
      });
      return (await this.getSnapshot(actorContext.tenantId)).rules;
    } catch (error) {
      this.tenants.clear();
      for (const [tenantId, state] of stateBackup) this.tenants.set(tenantId, state);
      this.audits.splice(auditCount);
      this.knowledgeAudits.splice(knowledgeAuditCount);
      throw error;
    } finally {
      this.transactionActive = false;
      release();
    }
  }

  addFact(tenantId: string, fact: RulesFactSnapshot): void {
    const state = this.tenants.get(tenantId)!;
    state.facts.push(fact);
    state.updatedAt = fact.updatedAt;
    this.knowledgeAudits.push({ tenantId, event: "knowledge.source.created" });
  }

  updateFact(tenantId: string, updated: RulesFactSnapshot): void {
    const state = this.tenants.get(tenantId)!;
    state.facts = state.facts.map((fact) => fact.id === updated.id ? updated : fact);
    state.updatedAt = updated.updatedAt;
    this.knowledgeAudits.push({ tenantId, event: "knowledge.source.updated" });
  }

  removeFact(tenantId: string, entryId: string): void {
    const state = this.tenants.get(tenantId)!;
    state.facts = state.facts.filter((fact) => fact.id !== entryId);
    this.knowledgeAudits.push({ tenantId, event: "knowledge.source.archived" });
  }
}

class MemoryKnowledgeService implements RulesKnowledgeService {
  private readonly repository: MemoryRulesRepository;
  private id = 0;
  private createCount = 0;
  private readonly records = new Map<string, RulesFactSnapshot>();
  failCreateOnCall?: number;

  constructor(repository: MemoryRulesRepository) {
    this.repository = repository;
  }

  async getById(
    tenantId: string,
    entryId: string,
  ): Promise<KnowledgeSourceDetails> {
    const record = this.records.get(`${tenantId}:${entryId}`);
    if (!record) throw new HttpError(404, "Knowledge source not found.");
    return detailFromFact(record);
  }

  async prepareManualSource(input: {
    title: string;
    category: RulesFactSnapshot["category"];
    content: string;
  }): Promise<PreparedKnowledgeWrite> {
    assert.equal(this.repository.transactionActive, false);
    return {
      source: { ...input, sourceType: "manual", sourceChecksum: "test-checksum" },
      chunks: [],
      embeddingModel: "fake-model",
    };
  }

  async createPrepared(
    context: { tenantId: string; membershipId: string; userId: string },
    prepared: PreparedKnowledgeWrite,
  ) {
    this.createCount += 1;
    if (this.failCreateOnCall === this.createCount) {
      throw new HttpError(500, "Injected Knowledge Base failure.");
    }
    this.id += 1;
    const id = `00000000-0000-4000-8000-${String(this.id).padStart(12, "0")}`;
    const record: RulesFactSnapshot = {
      id,
      title: prepared.source.title,
      category: prepared.source.category,
      content: prepared.source.content,
      approved: false,
      approvalStatus: "draft",
      currentVersion: 1,
      updatedAt: NOW.toISOString(),
    };
    this.records.set(`${context.tenantId}:${id}`, record);
    this.repository.addFact(context.tenantId, record);
    return { source: detailFromFact(record), duplicate: false };
  }

  async prepareRevision(
    context: { tenantId: string; membershipId: string; userId: string },
    entryId: string,
    input: { title: string; category: RulesFactSnapshot["category"]; content: string },
    expectedVersion: number,
  ): Promise<PreparedKnowledgeRevision> {
    assert.equal(this.repository.transactionActive, false);
    const record = this.records.get(`${context.tenantId}:${entryId}`);
    if (!record) throw new HttpError(404, "Knowledge source not found.");
    if (record.currentVersion !== expectedVersion) {
      throw new HttpError(409, "Knowledge source changed during this update.");
    }
    return {
      entryId,
      expectedVersion,
      source: { ...input, sourceType: "manual", sourceChecksum: "test-checksum" },
      chunks: [],
      embeddingModel: "fake-model",
    };
  }

  async revisePrepared(
    context: { tenantId: string; membershipId: string; userId: string },
    prepared: PreparedKnowledgeRevision,
  ): Promise<KnowledgeSourceDetails> {
    return this.update(
      context,
      prepared.entryId,
      prepared.source,
      prepared.expectedVersion,
    );
  }

  async update(
    context: { tenantId: string; membershipId: string; userId: string },
    entryId: string,
    input: { title?: string; category?: RulesFactSnapshot["category"]; content?: string },
    expectedVersion?: number,
  ): Promise<KnowledgeSourceDetails> {
    const record = this.records.get(`${context.tenantId}:${entryId}`);
    if (!record) throw new HttpError(404, "Knowledge source not found.");
    if (expectedVersion !== undefined && expectedVersion !== record.currentVersion) {
      throw new HttpError(409, "Knowledge source changed during this update.");
    }
    const updated: RulesFactSnapshot = {
      ...record,
      ...input,
      currentVersion: record.currentVersion + 1,
      approved: false,
      approvalStatus: "draft",
      updatedAt: NOW.toISOString(),
    };
    this.records.set(`${context.tenantId}:${entryId}`, updated);
    this.replaceFact(context.tenantId, updated);
    return detailFromFact(updated);
  }

  async archive(
    context: { tenantId: string; membershipId: string; userId: string },
    entryId: string,
    expectedVersion?: number,
  ): Promise<void> {
    const record = this.records.get(`${context.tenantId}:${entryId}`);
    if (!record) throw new HttpError(404, "Knowledge source not found.");
    if (expectedVersion !== undefined && expectedVersion !== record.currentVersion) {
      throw new HttpError(409, "Knowledge source changed during this update.");
    }
    this.records.delete(`${context.tenantId}:${entryId}`);
    this.repository.removeFact(context.tenantId, entryId);
  }

  async setApproval(
    tenantId: string,
    entryId: string,
    approvalStatus: RulesFactSnapshot["approvalStatus"],
  ): Promise<KnowledgeSourceDetails> {
    const record = this.records.get(`${tenantId}:${entryId}`);
    if (!record) throw new HttpError(404, "Knowledge source not found.");
    const updated = {
      ...record,
      approvalStatus,
      approved: approvalStatus === "approved",
      updatedAt: NOW.toISOString(),
    };
    this.records.set(`${tenantId}:${entryId}`, updated);
    this.repository.updateFact(tenantId, updated);
    return detailFromFact(updated);
  }

  seedFact(tenantId: string, fact: RulesFactSnapshot): void {
    this.records.set(`${tenantId}:${fact.id}`, fact);
  }

  replaceFact(tenantId: string, updated: RulesFactSnapshot): void {
    this.records.set(`${tenantId}:${updated.id}`, updated);
    this.repository.updateFact(tenantId, updated);
  }
}

class MemoryApprovalService implements RulesApprovalService {
  private readonly knowledge: MemoryKnowledgeService;
  failOnAction?: "submit" | "approve";

  constructor(knowledge: MemoryKnowledgeService) {
    this.knowledge = knowledge;
  }

  async submit(
    context: { tenantId: string; membershipId: string; userId: string },
    entryId: string,
  ) {
    if (this.failOnAction === "submit") {
      throw new HttpError(409, "Injected approval transition failure.");
    }
    return this.knowledge.setApproval(context.tenantId, entryId, "pending");
  }

  async approve(
    context: { tenantId: string; membershipId: string; userId: string },
    entryId: string,
  ) {
    if (this.failOnAction === "approve") {
      throw new HttpError(409, "Injected approval transition failure.");
    }
    return this.knowledge.setApproval(context.tenantId, entryId, "approved");
  }
}

function createHarness() {
  const repository = new MemoryRulesRepository();
  const knowledge = new MemoryKnowledgeService(repository);
  const approvals = new MemoryApprovalService(knowledge);
  const service = new RulesService(
    repository,
    knowledge,
    approvals,
    () => new Date("2026-12-17T00:00:00.000Z"),
  );
  return { repository, knowledge, approvals, service };
}

function inputFor(
  rules: AgentRules,
  overrides: Partial<AgentRules> = {},
): AgentRulesInput {
  return {
    companyFacts: rules.companyFacts.map((fact) => ({ ...fact })),
    intentRules: rules.intentRules.map((rule) => ({ ...rule })),
    updatedAt: rules.updatedAt,
    ...overrides,
  } as AgentRulesInput;
}

interface HttpTestContext {
  getToken(tenantId: string, permissions: string[]): Promise<string>;
  server: import("node:http").Server;
  baseUrl: string;
}

async function startHttp(service: RulesService): Promise<HttpTestContext> {
  const [{ createRulesRouter }, { createAccessToken }] = await Promise.all([
    import("../src/modules/rules/rules.routes.ts"),
    import("../src/auth/token-service.ts"),
  ]);
  const permissionsByTenant = new Map<string, string[]>();
  const authService: Authenticator = {
    authenticateSession: async () => undefined,
    activeMembership: async (userId, tenantId) => ({
      id: MEMBER_ID,
      status: "active",
      tenant: { id: tenantId, name: "Test", slug: "test", status: "active" },
      role: {
        id: randomUUID(),
        name: "Member",
        tenantId,
        systemRole: false,
        permissions: permissionsByTenant.get(tenantId) ?? [],
      },
    }),
  };
  const app = express();
  app.use(express.json());
  app.use("/api/rules", createRulesRouter(authService, service));
  app.use((error: unknown, _request: unknown, response: express.Response, _next: unknown) => {
    const statusCode = error instanceof HttpError ? error.statusCode : 500;
    response.status(statusCode).json({ error: error instanceof Error ? error.message : "Error" });
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test HTTP server failed to bind.");
  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}/api/rules`,
    async getToken(tenantId, permissions) {
      permissionsByTenant.set(tenantId, permissions);
      return createAccessToken(USER_ID, SESSION_ID, tenantId);
    },
  };
}

async function stopHttp(context: HttpTestContext): Promise<void> {
  context.server.close();
  await once(context.server, "close");
}

before(async () => {
  const { env } = await import("../src/config/env.ts");
  assert.equal(env.NODE_ENV, "test");
});

test("GET and PUT expose the frontend AgentRules contract", async () => {
  const harness = createHarness();
  const http = await startHttp(harness.service);
  try {
    const token = await http.getToken(TENANT_A, ["rules:read", "rules:update"]);
    const getResponse = await fetch(http.baseUrl, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(getResponse.status, 200);
    const current = await getResponse.json() as AgentRules;
    assert.deepEqual(Object.keys(current).sort(), ["companyFacts", "intentRules", "updatedAt"]);
    assert.equal(current.companyFacts.length, 0);
    assert.equal(current.intentRules.length, 12);

    const putResponse = await fetch(http.baseUrl, {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(inputFor(current)),
    });
    assert.equal(putResponse.status, 200);
    const updated = await putResponse.json() as AgentRules;
    assert.deepEqual(Object.keys(updated).sort(), ["companyFacts", "intentRules", "updatedAt"]);
    assert.equal(updated.intentRules.length, 12);
    assert.ok(Date.parse(updated.updatedAt) > Date.parse(current.updatedAt));
  } finally {
    await stopHttp(http);
  }
});

test("rules routes reject missing authentication and default-deny permissions", async () => {
  const harness = createHarness();
  const http = await startHttp(harness.service);
  try {
    const anonymous = await fetch(http.baseUrl);
    assert.equal(anonymous.status, 401);

    const token = await http.getToken(TENANT_A, []);
    const denied = await fetch(http.baseUrl, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(denied.status, 403);
  } finally {
    await stopHttp(http);
  }
});

test("rules reads and writes remain tenant isolated", async () => {
  const harness = createHarness();
  const http = await startHttp(harness.service);
  try {
    const rulesA = await harness.service.get(TENANT_A);
    const payload = inputFor(rulesA, {
      companyFacts: [{
        id: "client-local-id",
        title: "Tenant A fact",
        category: "company_intro",
        content: "Tenant A content",
        approved: false,
        updatedAt: NOW.toISOString(),
      }],
    });
    const tokenA = await http.getToken(TENANT_A, [
      "rules:update",
      "knowledge:create",
    ]);
    const responseA = await fetch(http.baseUrl, {
      method: "PUT",
      headers: { authorization: `Bearer ${tokenA}`, "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    assert.equal(responseA.status, 200);

    const tokenB = await http.getToken(TENANT_B, ["rules:read"]);
    const responseB = await fetch(http.baseUrl, {
      headers: { authorization: `Bearer ${tokenB}` },
    });
    const rulesB = await responseB.json() as AgentRules;
    assert.equal(rulesB.companyFacts.length, 0);
    assert.equal(rulesB.updatedAt, "2026-02-01T00:00:00.000Z");
  } finally {
    await stopHttp(http);
  }
});

test("PUT rejects malformed frontend contract input", async () => {
  const harness = createHarness();
  const http = await startHttp(harness.service);
  try {
    const token = await http.getToken(TENANT_A, ["rules:update"]);
    const response = await fetch(http.baseUrl, {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ companyFacts: [], intentRules: [] }),
    });
    assert.equal(response.status, 400);
  } finally {
    await stopHttp(http);
  }
});

test("locked intents cannot be weakened by PUT", async () => {
  const harness = createHarness();
  const current = await harness.service.get(TENANT_A);
  const attempted = current.intentRules.map((rule) =>
    rule.intent === "unknown" || rule.intent === "angry_legal"
      ? { ...rule, mode: "autopilot" as const, locked: false, reason: "user override" }
      : { ...rule },
  );
  const result = await harness.service.update(
    actor(TENANT_A, ["rules:update"]),
    inputFor(current, { intentRules: attempted }),
  );
  for (const intent of ["angry_legal", "unknown"] as const) {
    const locked = result.intentRules.find((rule) => rule.intent === intent);
    assert.equal(locked?.mode, "human_escalation_required");
    assert.equal(locked?.locked, true);
  }
});

test("stale concurrent updates produce one success and one conflict", async () => {
  const harness = createHarness();
  const current = await harness.service.get(TENANT_A);
  const payload = inputFor(current);
  const results = await Promise.allSettled([
    harness.service.update(actor(TENANT_A), payload),
    harness.service.update(actor(TENANT_A), payload),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  const rejected = results.find((result) => result.status === "rejected");
  assert.ok(rejected?.status === "rejected" && rejected.reason instanceof HttpError);
  assert.equal((rejected as PromiseRejectedResult).reason.statusCode, 409);
  assert.equal(harness.repository.audits.length, 1);
});

test("failure during the second Knowledge Base operation rolls back rules, facts, and audits", async () => {
  const harness = createHarness();
  const current = await harness.service.get(TENANT_A);
  const requested = inputFor(current, {
    companyFacts: [
      {
        id: "new-fact-one",
        title: "First fact",
        category: "company_intro",
        content: "First content",
        approved: false,
        updatedAt: NOW.toISOString(),
      },
      {
        id: "new-fact-two",
        title: "Second fact",
        category: "company_intro",
        content: "Second content",
        approved: false,
        updatedAt: NOW.toISOString(),
      },
    ],
    intentRules: current.intentRules.map((rule) => rule.intent === "faq"
      ? { ...rule, description: "Updated FAQ handling." }
      : { ...rule }),
  });
  harness.knowledge.failCreateOnCall = 2;

  await assert.rejects(
    harness.service.update(actor(TENANT_A, ["knowledge:create"]), requested),
    (error: unknown) => error instanceof HttpError && error.statusCode === 500,
  );
  const after = await harness.service.get(TENANT_A);
  assert.deepEqual(after, current);
  assert.equal(harness.repository.audits.length, 0);
  assert.equal(harness.repository.knowledgeAudits.length, 0);
});

test("approval transition failure rolls back the full Rules update and its audits", async () => {
  const harness = createHarness();
  const current = await harness.service.get(TENANT_A);
  const requested = inputFor(current, {
    companyFacts: [{
      id: "approved-fact",
      title: "Approved fact",
      category: "pricing_policy",
      content: "Must pass the existing approval workflow.",
      approved: true,
      updatedAt: NOW.toISOString(),
    }],
    intentRules: current.intentRules.map((rule) => rule.intent === "faq"
      ? { ...rule, description: "Updated FAQ handling." }
      : { ...rule }),
  });
  harness.approvals.failOnAction = "approve";

  await assert.rejects(
    harness.service.update(actor(TENANT_A, [
      "knowledge:create",
      "knowledge:submit",
      "knowledge:approve",
    ]), requested),
    (error: unknown) => error instanceof HttpError && error.statusCode === 409,
  );
  assert.deepEqual(await harness.service.get(TENANT_A), current);
  assert.equal(harness.repository.audits.length, 0);
  assert.equal(harness.repository.knowledgeAudits.length, 0);
});

test("intent updates are audited and company facts persist through the knowledge service", async () => {
  const harness = createHarness();
  const current = await harness.service.get(TENANT_A);
  const fact: CompanyFact = {
    id: "client-created-fact",
    title: "Company introduction",
    category: "company_intro",
    content: "A verified company fact.",
    approved: false,
    updatedAt: NOW.toISOString(),
  };
  const result = await harness.service.update(
    actor(TENANT_A, ["knowledge:create"]),
    inputFor(current, { companyFacts: [fact] }),
  );
  assert.equal(result.companyFacts.length, 1);
  assert.match(result.companyFacts[0]!.id, /^[0-9a-f-]{36}$/i);
  assert.equal(result.companyFacts[0]!.content, fact.content);
  assert.equal(harness.repository.audits.length, 1);
  assert.equal(harness.repository.audits[0]?.event, "rules.intent_configuration.updated");

  const reloaded = await harness.service.get(TENANT_A);
  assert.equal(reloaded.companyFacts[0]?.id, result.companyFacts[0]?.id);
  assert.equal(reloaded.companyFacts[0]?.approved, false);
});

test("company fact approval uses the existing submit and approve workflow", async () => {
  const harness = createHarness();
  const current = await harness.service.get(TENANT_A);
  const approvedFact: CompanyFact = {
    id: "new-fact",
    title: "Pricing policy",
    category: "pricing_policy",
    content: "Approved pricing fact.",
    approved: true,
    updatedAt: NOW.toISOString(),
  };
  const permissions = [
    "knowledge:create",
    "knowledge:submit",
    "knowledge:approve",
  ];
  const result = await harness.service.update(
    actor(TENANT_A, permissions),
    inputFor(current, { companyFacts: [approvedFact] }),
  );
  assert.equal(result.companyFacts[0]?.approved, true);
});

test("a stale company fact update is rejected by its existing version", async () => {
  const harness = createHarness();
  const fact: RulesFactSnapshot = {
    id: "00000000-0000-4000-8000-000000000099",
    title: "Prior title",
    category: "company_intro",
    content: "Prior content",
    approved: false,
    approvalStatus: "draft",
    currentVersion: 1,
    updatedAt: NOW.toISOString(),
  };
  harness.repository.addFact(TENANT_A, fact);
  harness.knowledge.seedFact(TENANT_A, fact);
  const current = await harness.service.get(TENANT_A);
  const requested = inputFor(current, {
    companyFacts: [{
      ...current.companyFacts[0]!,
      title: "Changed title",
      updatedAt: "2026-12-15T12:00:00.000Z",
    }],
  });
  await assert.rejects(
    harness.service.update(actor(TENANT_A, ["knowledge:update"]), requested),
    (error: unknown) => error instanceof HttpError && error.statusCode === 409,
  );
});
