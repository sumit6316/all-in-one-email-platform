import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { before, test } from "node:test";
import type { IntelligenceResult } from "../src/modules/ai-intelligence/ai-intelligence.types.ts";
import type { DraftDto } from "../src/modules/ai-reply-drafting/ai-reply-drafting.types.ts";
import type { WorkflowActor, WorkflowStage } from "../src/modules/ai-workflow/ai-workflow.types.ts";

process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "silent";
process.env.DATABASE_URL ??= "postgresql://test:test@localhost/test";
process.env.DIRECT_URL ??= "postgresql://test:test@localhost/test";
process.env.JWT_ACCESS_SECRET ??= randomUUID() + randomUUID();

const tenantId = randomUUID();
const messageId = randomUUID();
const conversationId = randomUUID();
const memberId = randomUUID();
const userId = randomUUID();
let AiEmailWorkflowOrchestrator: typeof import("../src/modules/ai-workflow/ai-workflow.service.ts").AiEmailWorkflowOrchestrator;
let hasWorkflowPermissions: typeof import("../src/modules/ai-workflow/ai-workflow.service.ts").hasWorkflowPermissions;
let HttpError: typeof import("../src/errors/http-error.ts").HttpError;

before(async () => {
  ({ AiEmailWorkflowOrchestrator, hasWorkflowPermissions } = await import(
    "../src/modules/ai-workflow/ai-workflow.service.ts"
  ));
  ({ HttpError } = await import("../src/errors/http-error.ts"));
});

function actor(): WorkflowActor {
  return {
    actorType: "user",
    tenantId,
    membershipId: memberId,
    userId,
  };
}

function result(
  overrides: Partial<IntelligenceResult> = {},
): IntelligenceResult {
  return {
    intent: "faq",
    sentiment: "neutral",
    urgency: "low",
    leadIntent: "medium",
    entities: [],
    escalationRequired: false,
    escalationReason: null,
    confidence: 0.9,
    explanation: "The sender asks a product question.",
    provider: "gemini",
    model: "test-model",
    promptVersion: "test",
    analyzedAt: new Date().toISOString(),
    fallback: false,
    ...overrides,
  };
}

class FakeIntelligence {
  calls = 0;
  explicitReanalysis = false;
  response = {
    analysis: {
      id: randomUUID(),
      conversationId,
      result: result(),
    },
    processing: false,
  };
  error: Error | null = null;

  async analyze(_actor: WorkflowActor, _messageId: string, explicitReanalysis = false) {
    this.calls += 1;
    this.explicitReanalysis = explicitReanalysis;
    if (this.error) throw this.error;
    return this.response;
  }
}

class FakeDrafting {
  calls = 0;
  response: {
    status: "drafted" | "processing" | "no_relevant_context";
    draft: DraftDto | null;
  } = {
    status: "drafted",
    draft: {
      id: randomUUID(),
      conversationId,
      sourceMessageId: messageId,
      versionNumber: 1,
      subject: "Re: Question",
      bodyText: "Here is an approved answer.",
      draftHash: "a".repeat(64),
      source: "ai",
      createdAt: new Date().toISOString(),
      model: "test-model",
      status: "draft",
      explanation: "Grounded in approved knowledge.",
      warnings: [],
      requiresHumanInput: false,
      knowledgeContext: "relevant",
      sourceReferences: [],
    },
  };
  error: Error | null = null;

  async createDraft() {
    this.calls += 1;
    if (this.error) throw this.error;
    return this.response;
  }
}

class FakeApprovals {
  calls = 0;
  submittedId: string | null = null;
  async submit(_actor: WorkflowActor, draftId: string) {
    this.calls += 1;
    this.submittedId = draftId;
  }
}

class FakeFailures {
  records: Array<{ stage: WorkflowStage; safeErrorCode: string }> = [];
  allowed = true;
  async hasWorkflowPermissions() {
    return this.allowed;
  }
  async lastFailure() {
    return null;
  }
  async recordFailure(input: {
    actor: WorkflowActor;
    messageId: string;
    stage: WorkflowStage;
    safeErrorCode: string;
    now: Date;
  }) {
    this.records.push({ stage: input.stage, safeErrorCode: input.safeErrorCode });
  }
}

function setup() {
  const intelligence = new FakeIntelligence();
  const drafting = new FakeDrafting();
  const approvals = new FakeApprovals();
  const failures = new FakeFailures();
  const orchestrator = new AiEmailWorkflowOrchestrator(
    intelligence,
    drafting,
    approvals,
    failures,
  );
  return { intelligence, drafting, approvals, failures, orchestrator };
}

test("automatically analyzes, drafts from approved context, and submits for review", async () => {
  const { intelligence, drafting, approvals, orchestrator } = setup();
  await orchestrator.run(actor(), messageId);

  assert.equal(intelligence.calls, 1);
  assert.equal(drafting.calls, 1);
  assert.equal(approvals.calls, 1);
  assert.equal(approvals.submittedId, drafting.response.draft?.id);
});

test("mandatory escalation and missing relevant knowledge stop before approval", async () => {
  const escalated = setup();
  escalated.intelligence.response.analysis.result = result({
    intent: "angry_legal",
    escalationRequired: true,
  });
  await escalated.orchestrator.run(actor(), messageId);
  assert.equal(escalated.drafting.calls, 0);
  assert.equal(escalated.approvals.calls, 0);

  const noContext = setup();
  noContext.drafting.response = { status: "no_relevant_context", draft: null };
  await noContext.orchestrator.run(actor(), messageId);
  assert.equal(noContext.approvals.calls, 0);
  assert.deepEqual(noContext.failures.records, [{ stage: "drafting", safeErrorCode: "no_relevant_context" }]);
});

test("workflow errors persist only a safe failure code and stage", async () => {
  const { drafting, failures, orchestrator } = setup();
  drafting.error = new HttpError(503, "provider response contains secret");

  await orchestrator.run(actor(), messageId);

  assert.deepEqual(failures.records, [
    { stage: "drafting", safeErrorCode: "http_503" },
  ]);
});

test("workflow automation requires every action permission", async () => {
  assert.equal(
    hasWorkflowPermissions([
      "ai:intelligence:run",
      "ai:replies:create",
      "ai:replies:submit",
    ]),
    true,
  );
  assert.equal(
    hasWorkflowPermissions(["ai:intelligence:run", "ai:replies:create"]),
    false,
  );

  const { failures, intelligence, drafting, approvals, orchestrator } = setup();
  failures.allowed = false;
  await orchestrator.run(actor(), messageId);
  assert.equal(intelligence.calls, 0);
  assert.equal(drafting.calls, 0);
  assert.equal(approvals.calls, 0);
});

test("scheduled retries request a fresh analysis", async () => {
  const { orchestrator, intelligence } = setup();
  orchestrator.schedule(actor(), messageId, true);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(intelligence.explicitReanalysis, true);
});
