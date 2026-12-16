import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { before, test } from "node:test";
import type {
  DraftClaim,
  DraftRecord,
  ReplyDraftActor,
  ReplyDraftContext,
  ReplyDraftRepository,
  ReplyGenerationInput,
  ReplyGenerationProvider,
  ReplyKnowledgeRetriever,
} from "../src/modules/ai-reply-drafting/ai-reply-drafting.types.ts";

process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "silent";
process.env.DATABASE_URL ??= "postgresql://test:test@localhost/test";
process.env.DIRECT_URL ??= "postgresql://test:test@localhost/test";
process.env.JWT_ACCESS_SECRET ??= randomUUID() + randomUUID();

const tenantId = randomUUID();
const conversationId = randomUUID();
const messageId = randomUUID();
const chunkId = randomUUID();
const entryId = randomUUID();
const revisionId = randomUUID();
const memberId = randomUUID();
const userId = randomUUID();
let AiReplyDraftingService: typeof import("../src/modules/ai-reply-drafting/ai-reply-drafting.service.ts").AiReplyDraftingService;
let HttpError: typeof import("../src/errors/http-error.ts").HttpError;

before(async () => {
  ({ AiReplyDraftingService } = await import(
    "../src/modules/ai-reply-drafting/ai-reply-drafting.service.ts"
  ));
  ({ HttpError } = await import("../src/errors/http-error.ts"));
});

function actor(): ReplyDraftActor {
  return {
    actorType: "user",
    tenantId,
    membershipId: memberId,
    userId,
  };
}

function context(
  overrides: Partial<ReplyDraftContext> = {},
): ReplyDraftContext {
  return {
    tenantId,
    conversationId,
    status: "open",
    intent: "faq",
    urgency: "normal",
    summary: "Customer is asking about the service.",
    humanTakeover: false,
    activeTakeover: false,
    lead: {
      name: "Alex Customer",
      email: "alex@example.com",
      company: "Example Corp",
      role: "Manager",
    },
    emailAccount: {
      id: randomUUID(),
      email: "team@example.com",
      status: "connected",
    },
    latestInbound: {
      id: messageId,
      direction: "inbound",
      fromEmailNormalized: "alex@example.com",
      toEmailNormalized: "team@example.com",
      subject: "Do you support shared inboxes?",
      bodyText: "Can several team members use one shared inbox?",
      status: "received",
      receivedAt: new Date("2026-04-04T10:00:00.000Z"),
      sentAt: null,
      createdAt: new Date("2026-04-04T10:00:00.000Z"),
    },
    history: [],
    intelligence: {
      intent: "faq",
      sentiment: "neutral",
      urgency: "low",
      leadIntent: "medium",
      escalationRequired: false,
      confidence: 0.9,
      explanation: "The sender asks about a product capability.",
    },
    ...overrides,
  };
}

function record(metadata?: unknown): DraftRecord {
  return {
    id: randomUUID(),
    tenantId,
    conversationId,
    sourceMessageId: messageId,
    versionNumber: 1,
    subject: "Re: Do you support shared inboxes?",
    bodyText: "Yes, multiple team members can use a shared inbox.",
    draftHash: "a".repeat(64),
    source: "ai",
    createdAt: new Date("2026-04-04T10:01:00.000Z"),
    model: "test-model",
    status: "succeeded",
    metadata:
      metadata ??
      {
        explanation: "The approved knowledge source directly answers the question.",
        warnings: [],
        requiresHumanInput: false,
        sourceReferences: [
          {
            chunkId,
            entryId,
            revisionId,
            version: 1,
            title: "Shared inboxes",
            sourceType: "faq",
            sourceUrl: null,
            sourceLocator: null,
            score: 0.92,
          },
        ],
      },
  };
}

class MemoryDraftRepository implements ReplyDraftRepository {
  currentContext = context();
  claim: DraftClaim = {
    kind: "claimed",
    executionId: randomUUID(),
    inputHash: "b".repeat(64),
    claimToken: randomUUID(),
  };
  storedDraft = record();
  savedInput: Parameters<ReplyDraftRepository["saveDraft"]>[0] | null = null;
  failedCode: string | null = null;
  beginCalls = 0;

  async getContext() {
    return this.currentContext;
  }

  async beginDraft() {
    this.beginCalls += 1;
    return this.claim;
  }

  async saveDraft(input: Parameters<ReplyDraftRepository["saveDraft"]>[0]) {
    this.savedInput = input;
    return this.storedDraft;
  }

  async failDraft(input: Parameters<ReplyDraftRepository["failDraft"]>[0]) {
    this.failedCode = input.safeErrorCode;
  }

  async getDraft() {
    return this.storedDraft;
  }

  async listConversationDrafts() {
    return { drafts: [this.storedDraft], total: 1 };
  }

  async listDraftVersions() {
    return { drafts: [this.storedDraft], total: 1 };
  }
}

class MemoryRetriever implements ReplyKnowledgeRetriever {
  calls: Array<{ tenantId: string; query: string; limit?: number }> = [];
  response = {
    hasRelevantContext: true,
    noRelevantContext: false,
    results: [
      {
        chunkId,
        entryId,
        revisionId,
        version: 1,
        title: "Shared inboxes",
        category: "product_service" as const,
        sourceType: "faq" as const,
        sourceUrl: null,
        sourceLocator: null,
        content: "Multiple team members can access a shared inbox.",
        score: 0.92,
        sourceTrust: "untrusted" as const,
      },
    ],
  };

  async retrieve(tenant: string, query: string, limit?: number) {
    this.calls.push({ tenantId: tenant, query, limit });
    return this.response;
  }
}

class MemoryProvider implements ReplyGenerationProvider {
  readonly model = "test-model";
  calls = 0;
  response: unknown = {
    subject: "Re: Do you support shared inboxes?",
    bodyText: "Yes, multiple team members can use a shared inbox.",
    suggestedGreeting: null,
    suggestedClosing: null,
    usedSourceChunkIds: [chunkId],
    explanation: "The approved knowledge source directly answers the question.",
    warnings: [],
    requiresHumanInput: false,
  };
  error: Error | null = null;
  lastInput: ReplyGenerationInput | null = null;

  async generate(input: ReplyGenerationInput) {
    this.calls += 1;
    this.lastInput = input;
    if (this.error) throw this.error;
    return this.response;
  }
}

function setup() {
  const repository = new MemoryDraftRepository();
  const provider = new MemoryProvider();
  const retriever = new MemoryRetriever();
  const service = new AiReplyDraftingService(
    repository,
    provider,
    retriever,
    () => new Date("2026-04-04T10:02:00.000Z"),
  );
  return { repository, provider, retriever, service };
}

test("generates and saves a tenant-scoped immutable draft with approved citations", async () => {
  const { repository, provider, retriever, service } = setup();
  const result = await service.createDraft(actor(), conversationId, {
    tone: "professional",
  });

  assert.equal(result.status, "drafted");
  assert.equal(result.draft?.status, "draft");
  assert.equal(result.draft?.sourceMessageId, messageId);
  assert.equal(result.draft?.sourceReferences[0]?.chunkId, chunkId);
  assert.equal(result.draft?.requiresHumanInput, false);
  assert.equal(repository.savedInput?.sourceMessageId, messageId);
  assert.equal(provider.calls, 1);
  assert.equal(retriever.calls[0]?.tenantId, tenantId);
  assert.equal(
    provider.lastInput?.lead
      ? "email" in provider.lastInput.lead
      : false,
    false,
  );
  assert.equal(provider.lastInput?.approvedKnowledge[0]?.chunkId, chunkId);
});

test("returns explicit no-relevant-context without generating or saving a draft", async () => {
  const { repository, provider, retriever, service } = setup();
  retriever.response = {
    hasRelevantContext: false,
    noRelevantContext: true,
    results: [],
  };

  const result = await service.createDraft(actor(), conversationId, {
    tone: "friendly",
  });

  assert.equal(result.status, "no_relevant_context");
  assert.equal(result.knowledgeContext.noRelevantContext, true);
  assert.equal(result.draft, null);
  assert.equal(provider.calls, 0);
  assert.equal(repository.beginCalls, 0);
});

test("blocks takeover and mandatory escalation before retrieval", async () => {
  const { repository, retriever, provider, service } = setup();
  repository.currentContext = context({ activeTakeover: true });

  await assert.rejects(
    service.createDraft(actor(), conversationId, { tone: "professional" }),
    (error: unknown) =>
      error instanceof HttpError && error.statusCode === 409,
  );
  assert.equal(retriever.calls.length, 0);
  assert.equal(provider.calls, 0);

  repository.currentContext = context({
    intelligence: {
      ...context().intelligence!,
      escalationRequired: true,
    },
  });
  await assert.rejects(
    service.createDraft(actor(), conversationId, { tone: "professional" }),
    (error: unknown) =>
      error instanceof HttpError && error.statusCode === 409,
  );
});

test("rejects citations not present in approved retrieval results and records safe failure", async () => {
  const { repository, provider, service } = setup();
  provider.response = {
    subject: "Re: Do you support shared inboxes?",
    bodyText: "A fabricated answer.",
    suggestedGreeting: null,
    suggestedClosing: null,
    usedSourceChunkIds: [randomUUID()],
    explanation: "No evidence.",
    warnings: [],
    requiresHumanInput: false,
  };

  await assert.rejects(
    service.createDraft(actor(), conversationId, { tone: "professional" }),
    (error: unknown) =>
      error instanceof HttpError && error.statusCode === 503,
  );
  assert.equal(repository.failedCode, "invalid_provider_response");
  assert.equal(repository.savedInput, null);
});

test("returns an existing idempotent draft without another provider call", async () => {
  const { repository, provider, service } = setup();
  const existingDraft = record();
  repository.claim = { kind: "existing", draft: existingDraft };

  const result = await service.createDraft(actor(), conversationId, {
    tone: "professional",
  });

  assert.equal(result.status, "drafted");
  assert.equal(result.draft?.id, existingDraft.id);
  assert.equal(provider.calls, 0);
});

test("records provider failures using a safe error code", async () => {
  const { repository, provider, service } = setup();
  provider.error = new Error("sensitive provider response body");

  await assert.rejects(
    service.createDraft(actor(), conversationId, { tone: "formal" }),
    (error: unknown) =>
      error instanceof HttpError && error.statusCode === 503,
  );
  assert.equal(repository.failedCode, "generation_failed");
});
