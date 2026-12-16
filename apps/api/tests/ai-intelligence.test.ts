import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { before, test } from "node:test";
import express from "express";
import type {
  IntelligenceActor,
  IntelligenceAnalysisRecord,
  IntelligenceClassifier,
  IntelligenceMessageContext,
  IntelligenceRepository,
  IntelligenceResult,
} from "../src/modules/ai-intelligence/ai-intelligence.types.ts";

process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "silent";
process.env.DATABASE_URL ??= "postgresql://test:test@localhost/test";
process.env.DIRECT_URL ??= "postgresql://test:test@localhost/test";
process.env.JWT_ACCESS_SECRET ??= randomUUID() + randomUUID();

const TENANT_A = randomUUID();
const TENANT_B = randomUUID();
const USER_ID = randomUUID();
const MEMBER_ID = randomUUID();
const SESSION_ID = randomUUID();
const MESSAGE_ID = randomUUID();
const CONVERSATION_ID = randomUUID();
let AiIntelligenceService: typeof import("../src/modules/ai-intelligence/ai-intelligence.service.ts").AiIntelligenceService;
let GeminiClassifierProvider: typeof import("../src/modules/ai-intelligence/gemini-classifier.provider.ts").GeminiClassifierProvider;
let IntelligenceProviderError: typeof import("../src/modules/ai-intelligence/gemini-classifier.provider.ts").IntelligenceProviderError;

function actor(tenantId = TENANT_A): IntelligenceActor {
  return {
    tenantId,
    actorType: "user",
    membershipId: MEMBER_ID,
    userId: USER_ID,
  };
}

function message(tenantId = TENANT_A): IntelligenceMessageContext {
  return {
    id: MESSAGE_ID,
    conversationId: CONVERSATION_ID,
    fromEmailNormalized: "customer@example.com",
    subject: "Can we meet Tuesday?",
    bodyText: "Please connect me with a person to discuss the annual plan.",
    receivedAt: new Date("2026-12-15T12:00:00.000Z"),
    conversation: {
      id: CONVERSATION_ID,
      leadId: null,
      status: "open",
      humanTakeover: false,
      lastInboundAt: new Date("2026-12-15T12:00:00.000Z"),
    },
  };
}

function output(overrides: Record<string, unknown> = {}) {
  return {
    intent: "meeting_request",
    sentiment: "positive",
    urgency: "medium",
    leadIntent: "high",
    entities: [
      {
        type: "date",
        value: "Tuesday",
        evidence: "meet Tuesday",
      },
    ],
    escalationRequired: false,
    escalationReason: null,
    confidence: 0.91,
    explanation: "The sender wants to discuss an annual plan.",
    ...overrides,
  };
}

class FakeClassifier implements IntelligenceClassifier {
  readonly model = "gemini-2.5-flash-lite";
  calls = 0;
  response: unknown = output();
  error: Error | null = null;
  lastInput: { from: string; subject: string; bodyText: string } | null = null;

  async classify(input: {
    from: string;
    subject: string;
    bodyText: string;
  }): Promise<unknown> {
    this.calls += 1;
    this.lastInput = input;
    if (this.error) throw this.error;
    return this.response;
  }
}

class MemoryIntelligenceRepository implements IntelligenceRepository {
  readonly records = new Map<string, IntelligenceAnalysisRecord>();
  private readonly correlations = new Map<string, string>();
  readonly message: IntelligenceMessageContext;

  constructor(messageRecord = message()) {
    this.message = messageRecord;
  }

  async claimAnalysis(input: {
    actor: IntelligenceActor;
    messageId: string;
    model: string;
    correlationId: string;
    now: Date;
  }) {
    if (
      input.actor.tenantId !== TENANT_A ||
      input.messageId !== this.message.id ||
      this.message.conversation.id !== CONVERSATION_ID
    ) {
      return { kind: "notFound" as const };
    }
    const key = `${input.actor.tenantId}:${input.correlationId}`;
    const previousId = this.correlations.get(key);
    if (previousId) {
      const previous = this.records.get(previousId);
      if (!previous) throw new Error("Missing test analysis.");
      return previous.status === "running"
        ? { kind: "running" as const, analysis: previous }
        : { kind: "existing" as const, analysis: previous };
    }
    const record: IntelligenceAnalysisRecord = {
      id: randomUUID(),
      tenantId: input.actor.tenantId,
      conversationId: this.message.conversationId,
      emailMessageId: this.message.id,
      model: input.model,
      status: "running",
      safeErrorCode: null,
      createdAt: input.now,
      startedAt: input.now,
      completedAt: null,
      resultMetadata: null,
    };
    this.correlations.set(key, record.id);
    this.records.set(record.id, record);
    return {
      kind: "claimed" as const,
      executionId: record.id,
      inputHash: "a".repeat(64),
      message: this.message,
    };
  }

  async completeAnalysis(input: {
    actor: IntelligenceActor;
    executionId: string;
    inputHash: string;
    result: IntelligenceResult;
    failed: boolean;
    safeErrorCode: string | null;
    now: Date;
  }): Promise<IntelligenceAnalysisRecord> {
    const current = this.records.get(input.executionId);
    if (!current || current.tenantId !== input.actor.tenantId) {
      throw new Error("Analysis does not belong to tenant.");
    }
    const completed: IntelligenceAnalysisRecord = {
      ...current,
      status: input.failed ? "failed" : "succeeded",
      safeErrorCode: input.safeErrorCode,
      completedAt: input.now,
      resultMetadata: { result: input.result },
    };
    this.records.set(current.id, completed);
    return completed;
  }

  async getAnalysis(tenantId: string, analysisId: string) {
    const found = this.records.get(analysisId);
    return found?.tenantId === tenantId ? found : null;
  }

  async listConversationAnalyses(
    tenantId: string,
    conversationId: string,
    page: number,
    limit: number,
  ) {
    const all = [...this.records.values()]
      .filter(
        (record) =>
          record.tenantId === tenantId &&
          record.conversationId === conversationId,
      )
      .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime());
    return {
      analyses: all.slice((page - 1) * limit, page * limit),
      total: all.length,
    };
  }

  async getAnalysisMessage(tenantId: string, analysisId: string) {
    const found = this.records.get(analysisId);
    return found?.tenantId === tenantId ? found.emailMessageId : null;
  }
}

test("classifies structured intent, sentiment, urgency, lead intent and traceable entities", async () => {
  const repository = new MemoryIntelligenceRepository();
  const classifier = new FakeClassifier();
  const service = new AiIntelligenceService(repository, classifier);

  const result = await service.analyze(actor(), MESSAGE_ID);

  assert.equal(result.analysis.status, "succeeded");
  assert.equal(result.analysis.result?.intent, "meeting_request");
  assert.equal(result.analysis.result?.sentiment, "positive");
  assert.equal(result.analysis.result?.leadIntent, "high");
  assert.equal(result.analysis.result?.entities[0]?.evidence, "meet Tuesday");
  assert.equal(result.analysis.result?.provider, "gemini");
  assert.equal(result.analysis.result?.fallback, false);
  assert.equal(result.analysis.result?.escalationRequired, true);
  assert.match(result.analysis.result?.escalationReason ?? "", /human assistance/);
});

test("unknown intent cannot suppress mandatory escalation", async () => {
  const repository = new MemoryIntelligenceRepository();
  const classifier = new FakeClassifier();
  classifier.response = output({
    intent: "unknown",
    escalationRequired: false,
    escalationReason: null,
  });
  const service = new AiIntelligenceService(repository, classifier);

  const result = await service.analyze(actor(), MESSAGE_ID);

  assert.equal(result.analysis.result?.intent, "unknown");
  assert.equal(result.analysis.result?.escalationRequired, true);
  assert.match(result.analysis.result?.escalationReason ?? "", /could not be safely determined/);
});

test("legal risk triggers escalation even when the classifier declines it", async () => {
  const legalMessage = {
    ...message(),
    bodyText: "I will sue your company if this issue is not resolved.",
  };
  const repository = new MemoryIntelligenceRepository(legalMessage);
  const classifier = new FakeClassifier();
  classifier.response = output({
    intent: "objection",
    entities: [],
    escalationRequired: false,
    escalationReason: null,
  });
  const service = new AiIntelligenceService(repository, classifier);

  const result = await service.analyze(actor(), MESSAGE_ID);

  assert.equal(result.analysis.result?.escalationRequired, true);
  assert.match(result.analysis.result?.escalationReason ?? "", /legally sensitive/);
});

test("malformed and ungrounded classifier output is stored as conservative fallback", async () => {
  const repository = new MemoryIntelligenceRepository();
  const classifier = new FakeClassifier();
  classifier.response = output({
    entities: [
      { type: "organization", value: "Acme", evidence: "Acme requested a refund." },
    ],
  });
  const service = new AiIntelligenceService(repository, classifier);

  const result = await service.analyze(actor(), MESSAGE_ID);

  assert.equal(result.analysis.status, "failed");
  assert.equal(result.analysis.safeErrorCode, "invalid_classifier_output");
  assert.equal(result.analysis.result?.fallback, true);
  assert.equal(result.analysis.result?.intent, "unknown");
  assert.equal(result.analysis.result?.escalationRequired, true);
  assert.deepEqual(result.analysis.result?.entities, []);
});

test("same message and model are idempotent; explicit re-analysis creates history", async () => {
  const repository = new MemoryIntelligenceRepository();
  const classifier = new FakeClassifier();
  const service = new AiIntelligenceService(repository, classifier);

  const first = await service.analyze(actor(), MESSAGE_ID);
  const duplicate = await service.analyze(actor(), MESSAGE_ID);
  const reanalysis = await service.reanalyze(actor(), first.analysis.id);

  assert.equal(classifier.calls, 2);
  assert.equal(duplicate.analysis.id, first.analysis.id);
  assert.notEqual(reanalysis.analysis.id, first.analysis.id);
  assert.equal(
    (await service.history(TENANT_A, CONVERSATION_ID, 1, 25)).pagination.total,
    2,
  );
  assert.equal(await service.get(TENANT_B, first.analysis.id).catch(() => null), null);
});

test("concurrent duplicate analyses make one provider request", async () => {
  const repository = new MemoryIntelligenceRepository();
  const classifier = new FakeClassifier();
  const service = new AiIntelligenceService(repository, classifier);

  const [first, second] = await Promise.all([
    service.analyze(actor(), MESSAGE_ID),
    service.analyze(actor(), MESSAGE_ID),
  ]);

  assert.equal(classifier.calls, 1);
  assert.ok(first.analysis.id === second.analysis.id || first.processing || second.processing);
});

test("provider failure returns safe mandatory-escalation fallback without leaking details", async () => {
  const repository = new MemoryIntelligenceRepository();
  const classifier = new FakeClassifier();
  classifier.error = new IntelligenceProviderError("provider_timeout");
  const service = new AiIntelligenceService(repository, classifier);

  const result = await service.analyze(actor(), MESSAGE_ID);

  assert.equal(result.analysis.status, "failed");
  assert.equal(result.analysis.safeErrorCode, "provider_timeout");
  assert.equal(result.analysis.result?.escalationRequired, true);
  assert.equal(result.analysis.result?.explanation.includes("provider_timeout"), false);
});

test("Gemini provider uses a bounded request, API-key header and validates the response envelope", async () => {
  const provider = new GeminiClassifierProvider({
    apiKey: "test-key",
    model: "gemini-2.5-flash-lite",
    fetchImplementation: async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.search, "");
      assert.equal(new Headers(init?.headers).get("x-goog-api-key"), "test-key");
      const body = JSON.parse(String(init?.body)) as {
        generationConfig: { maxOutputTokens: number };
        systemInstruction: { parts: Array<{ text: string }> };
      };
      assert.equal(body.generationConfig.maxOutputTokens, 2000);
      assert.match(body.systemInstruction.parts[0]?.text ?? "", /untrusted data/);
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(output()) }] } }],
        }),
        { status: 200 },
      );
    },
  });

  const response = await provider.classify({
    from: "customer@example.com",
    subject: "Question",
    bodyText: "Could we meet Tuesday?",
  });
  assert.deepEqual(response, output());
});

test("unconfigured Gemini provider fails with a safe typed error", async () => {
  const provider = new GeminiClassifierProvider({
    model: "gemini-2.5-flash-lite",
  });
  await assert.rejects(
    provider.classify({ from: "a@example.com", subject: "Help", bodyText: "Need help." }),
    (error: unknown) =>
      error instanceof IntelligenceProviderError &&
      error.code === "provider_not_configured",
  );
});

test("Gemini provider retries one transient error and does not retry more", async () => {
  let attempts = 0;
  const provider = new GeminiClassifierProvider({
    apiKey: "test-key",
    model: "gemini-2.5-flash-lite",
    fetchImplementation: async () => {
      attempts += 1;
      if (attempts === 1) return new Response("", { status: 503 });
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(output()) }] } }],
        }),
        { status: 200 },
      );
    },
  });
  await provider.classify({
    from: "customer@example.com",
    subject: "Question",
    bodyText: "Could we meet Tuesday?",
  });
  assert.equal(attempts, 2);
});

let createAccessToken: typeof import("../src/auth/token-service.ts").createAccessToken;
let createRouter: typeof import("../src/modules/ai-intelligence/ai-intelligence.routes.ts").createAiIntelligenceRouter;
let errorHandler: typeof import("../src/middleware/error-handler.ts").errorHandler;
let notFoundHandler: typeof import("../src/middleware/error-handler.ts").notFoundHandler;
let requestLogger: typeof import("../src/middleware/request-logger.ts").requestLogger;

before(async () => {
  ({ AiIntelligenceService } = await import("../src/modules/ai-intelligence/ai-intelligence.service.ts"));
  ({ GeminiClassifierProvider, IntelligenceProviderError } = await import("../src/modules/ai-intelligence/gemini-classifier.provider.ts"));
  ({ createAccessToken } = await import("../src/auth/token-service.ts"));
  ({ createAiIntelligenceRouter: createRouter } = await import("../src/modules/ai-intelligence/ai-intelligence.routes.ts"));
  ({ errorHandler, notFoundHandler } = await import("../src/middleware/error-handler.ts"));
  ({ requestLogger } = await import("../src/middleware/request-logger.ts"));
});

test("AI intelligence routes require authentication, active tenant and explicit permission", async () => {
  const repository = new MemoryIntelligenceRepository();
  const classifier = new FakeClassifier();
  const app = express();
  let permissions: string[] = [];
  app.use(requestLogger);
  app.use(express.json());
  app.use(
    "/api/ai/intelligence",
    createRouter(
      {
        authenticateSession: async () => undefined,
        activeMembership: async (userId, tenantId) => ({
          id: MEMBER_ID,
          status: "active",
          tenant: { id: tenantId, name: "Tenant", slug: "tenant", status: "active" },
          role: {
            id: randomUUID(),
            name: "member",
            tenantId,
            systemRole: false,
            permissions,
          },
        }),
      },
      repository,
      classifier,
    ),
  );
  app.use(notFoundHandler);
  app.use(errorHandler);
  const server = app.listen(0);
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}/api/ai/intelligence`;
  const token = await createAccessToken(USER_ID, SESSION_ID, TENANT_A);

  try {
    const anonymous = await fetch(`${baseUrl}/analyze/${MESSAGE_ID}`, {
      method: "POST",
    });
    assert.equal(anonymous.status, 401);

    const denied = await fetch(`${baseUrl}/analyze/${MESSAGE_ID}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(denied.status, 403);

    permissions = ["ai:intelligence:run"];
    const allowed = await fetch(`${baseUrl}/analyze/${MESSAGE_ID}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(allowed.status, 200);
    const payload = (await allowed.json()) as {
      analysis: { result: { escalationRequired: boolean } };
    };
    assert.equal(payload.analysis.result.escalationRequired, true);
  } finally {
    server.close();
    await once(server, "close");
  }
});
