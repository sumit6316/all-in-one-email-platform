import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { HttpError } from "../../errors/http-error.ts";
import {
  GeminiProviderError,
  type GeminiProviderErrorCode,
} from "../ai-shared/gemini-json-client.ts";
import {
  draftListQuerySchema,
  replyGenerationOutputSchema,
  type CreateReplyDraftInput,
} from "./ai-reply-drafting.validation.ts";
import type {
  DraftDto,
  DraftPage,
  DraftRecord,
  ReplyCitation,
  ReplyDraftActor,
  ReplyDraftContext,
  ReplyDraftRepository,
  ReplyGenerationInput,
  ReplyGenerationOutput,
  ReplyGenerationProvider,
  ReplyKnowledgeRetriever,
} from "./ai-reply-drafting.types.ts";

const promptVersion = "ai-reply-drafting-v1";

const citationSchema = z
  .object({
    chunkId: z.string().uuid(),
    entryId: z.string().uuid(),
    revisionId: z.string().uuid(),
    version: z.number().int().positive(),
    title: z.string(),
    sourceType: z.string(),
    sourceUrl: z.string().nullable(),
    sourceLocator: z.string().nullable(),
    score: z.number().finite(),
  })
  .strict();

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function errorCode(error: unknown): GeminiProviderErrorCode | "invalid_output" | "generation_failed" {
  if (error instanceof GeminiProviderError) return error.code;
  return error instanceof z.ZodError ? "invalid_output" : "generation_failed";
}

function dtoFromRecord(record: DraftRecord): DraftDto {
  const metadata = asRecord(record.metadata);
  const parsedCitations = z
    .array(citationSchema)
    .max(20)
    .safeParse(metadata?.sourceReferences ?? []);
  return {
    id: record.id,
    conversationId: record.conversationId,
    sourceMessageId: record.sourceMessageId,
    versionNumber: record.versionNumber,
    subject: record.subject,
    bodyText: record.bodyText,
    draftHash: record.draftHash,
    source: record.source,
    createdAt: record.createdAt.toISOString(),
    model: record.model,
    status: "draft",
    explanation:
      typeof metadata?.explanation === "string"
        ? metadata.explanation.slice(0, 500)
        : null,
    warnings: Array.isArray(metadata?.warnings)
      ? metadata.warnings.filter((warning): warning is string => typeof warning === "string").slice(0, 10)
      : [],
    requiresHumanInput: metadata?.requiresHumanInput !== false,
    knowledgeContext: "relevant",
    sourceReferences: parsedCitations.success ? parsedCitations.data : [],
  };
}

function responseInput(
  context: ReplyDraftContext,
  tone: CreateReplyDraftInput["tone"],
  approvedKnowledge: ReplyGenerationInput["approvedKnowledge"],
  followUp?: ReplyGenerationInput["followUp"],
): ReplyGenerationInput {
  const latest = context.latestInbound;
  if (!latest || !context.intelligence) {
    throw new HttpError(409, "Email intelligence is required before drafting.");
  }
  const history = context.history.slice(-8).map((message) => ({
    direction: message.direction,
    from: message.direction === "inbound" ? "sender" : "team",
    to: message.direction === "inbound" ? "team" : "sender",
    subject: message.subject.slice(0, 300),
    bodyText: (message.bodyText ?? "").slice(-1_500),
  }));
  return {
    tone,
    ...(followUp ? { followUp } : {}),
    conversation: {
      intent: context.intent,
      urgency: context.urgency,
      summary: context.summary?.slice(0, 1_000) ?? null,
      history,
    },
    lead: context.lead
      ? {
          name: context.lead.name,
          company: context.lead.company,
          role: context.lead.role,
        }
      : null,
    latestMessage: {
      from: "sender",
      subject: latest.subject.slice(0, 500),
      bodyText: (latest.bodyText ?? "").slice(0, 8_000),
    },
    intelligence: {
      intent: context.intelligence.intent,
      sentiment: context.intelligence.sentiment,
      urgency: context.intelligence.urgency,
      leadIntent: context.intelligence.leadIntent,
      confidence: context.intelligence.confidence,
    },
    approvedKnowledge,
  };
}

function inputHash(
  context: ReplyDraftContext,
  input: ReplyGenerationInput,
  citations: ReplyCitation[],
): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        promptVersion,
        followUp: input.followUp,
        sourceMessageId: context.latestInbound?.id,
        conversationId: context.conversationId,
        emailAccountId: context.emailAccount?.id,
        tone: input.tone,
        intent: input.conversation.intent,
        urgency: input.conversation.urgency,
        history: context.history.map((message) => [
          message.id,
          message.direction,
          message.subject,
          message.bodyText,
        ]),
        lead: input.lead,
        knowledge: citations.map((citation) => [
          citation.chunkId,
          citation.version,
          citation.score,
        ]),
      }),
      "utf8",
    )
    .digest("hex");
}

function deterministicCorrelationId(inputHashValue: string): string {
  const hex = createHash("sha256")
    .update(`reply:${inputHashValue}`)
    .digest("hex")
    .slice(0, 32)
    .split("");
  hex[12] = "5";
  hex[16] = "a";
  const value = hex.join("");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

export class AiReplyDraftingService {
  private readonly repository: ReplyDraftRepository;
  private readonly provider: ReplyGenerationProvider;
  private readonly retrieval: ReplyKnowledgeRetriever;
  private readonly clock: () => Date;

  constructor(
    repository: ReplyDraftRepository,
    provider: ReplyGenerationProvider,
    retrieval: ReplyKnowledgeRetriever,
    clock: () => Date = () => new Date(),
  ) {
    this.repository = repository;
    this.provider = provider;
    this.retrieval = retrieval;
    this.clock = clock;
  }

  async createDraft(
    actor: ReplyDraftActor,
    conversationId: string,
    input: CreateReplyDraftInput,
    regenerate = false,
    followUp?: ReplyGenerationInput["followUp"],
  ): Promise<{
    status: "drafted" | "processing" | "no_relevant_context";
    draft: DraftDto | null;
    knowledgeContext: {
      hasRelevantContext: boolean;
      noRelevantContext: boolean;
      results: ReplyCitation[];
    };
  }> {
    const context = await this.repository.getContext(actor.tenantId, conversationId);
    if (!context) throw new HttpError(404, "Conversation not found.");
    this.assertEligible(context);

    const latestMessage = context.latestInbound;
    if (!latestMessage || !context.intelligence) {
      throw new HttpError(409, "Email intelligence is required before drafting.");
    }
    const searchText = `${latestMessage.subject}\n${latestMessage.bodyText ?? ""}`
      .trim()
      .slice(0, 2_000);
    const knowledge = searchText.length >= 3
      ? await this.retrieval.retrieve(actor.tenantId, searchText, 5)
      : { hasRelevantContext: false, noRelevantContext: true, results: [] };
    const citations: ReplyCitation[] = knowledge.results.map((result) => ({
      chunkId: result.chunkId,
      entryId: result.entryId,
      revisionId: result.revisionId,
      version: result.version,
      title: result.title,
      sourceType: result.sourceType,
      sourceUrl: result.sourceUrl,
      sourceLocator: result.sourceLocator,
      score: result.score,
    }));
    if (!knowledge.hasRelevantContext || citations.length === 0) {
      return {
        status: "no_relevant_context",
        draft: null,
        knowledgeContext: {
          hasRelevantContext: false,
          noRelevantContext: true,
          results: [],
        },
      };
    }

    const providerInput = responseInput(
      context,
      input.tone,
      knowledge.results.map((result) => ({
        chunkId: result.chunkId,
        title: result.title,
        sourceType: result.sourceType,
        sourceUrl: result.sourceUrl,
        version: result.version,
        content: result.content.slice(0, 2_000),
      })),
      followUp,
    );
    const hash = inputHash(context, providerInput, citations);
    const claim = await this.repository.beginDraft({
      actor,
      conversationId,
      sourceMessageId: latestMessage.id,
      correlationId: regenerate ? randomUUID() : deterministicCorrelationId(hash),
      inputHash: hash,
      model: this.provider.model,
      tone: input.tone,
      now: this.clock(),
    });
    if (claim.kind === "notFound") throw new HttpError(404, "Conversation not found.");
    if (claim.kind === "blocked") throw new HttpError(409, claim.reason);
    if (claim.kind === "existing") {
      return {
        status: "drafted",
        draft: dtoFromRecord(claim.draft),
        knowledgeContext: {
          hasRelevantContext: true,
          noRelevantContext: false,
          results: citations,
        },
      };
    }

    if (claim.kind === "running") {
      return {
        status: "processing",
        draft: null,
        knowledgeContext: {
          hasRelevantContext: true,
          noRelevantContext: false,
          results: citations,
        },
      };
    }

    let generated: ReplyGenerationOutput;
    try {
      const rawOutput = await this.provider.generate(providerInput);
      const parsed = replyGenerationOutputSchema.safeParse(rawOutput);
      if (!parsed.success) throw parsed.error;
      const usedSourceChunkIds = parsed.data.usedSourceChunkIds;
      const uniqueIds = new Set(usedSourceChunkIds);
      const citationIds = new Set(citations.map((citation) => citation.chunkId));
      if (
        uniqueIds.size !== usedSourceChunkIds.length ||
        usedSourceChunkIds.length === 0 ||
        usedSourceChunkIds.some((id) => !citationIds.has(id))
      ) {
        throw new GeminiProviderError("invalid_provider_response");
      }
      const cited: ReplyCitation[] = [];
      for (const id of usedSourceChunkIds) {
        const citation = citations.find((candidate) => candidate.chunkId === id);
        if (!citation) {
          throw new GeminiProviderError("invalid_provider_response");
        }
        cited.push(citation);
      }
      generated = {
        ...parsed.data,
        requiresHumanInput:
          parsed.data.requiresHumanInput ||
          parsed.data.warnings.length > 0,
      };
      const saved = await this.repository.saveDraft({
        actor,
        executionId: claim.executionId,
        claimToken: claim.claimToken,
        conversationId,
        sourceMessageId: latestMessage.id,
        inputHash: claim.inputHash,
        model: this.provider.model,
        tone: input.tone,
        generated,
        citations: cited,
        now: this.clock(),
      });
      if ("kind" in saved) {
        throw new HttpError(409, saved.reason);
      }
      return {
        status: "drafted",
        draft: dtoFromRecord(saved),
        knowledgeContext: {
          hasRelevantContext: true,
          noRelevantContext: false,
          results: cited,
        },
      };
    } catch (error) {
      if (error instanceof HttpError) throw error;
      const safeErrorCode = errorCode(error);
      await this.repository.failDraft({
        actor,
        executionId: claim.executionId,
        claimToken: claim.claimToken,
        safeErrorCode,
        now: this.clock(),
      });
      throw new HttpError(503, "Reply draft generation is temporarily unavailable.");
    }
  }

  async getDraft(actor: ReplyDraftActor, draftId: string): Promise<DraftDto> {
    const record = await this.repository.getDraft(actor.tenantId, draftId);
    if (!record) throw new HttpError(404, "Reply draft not found.");
    return dtoFromRecord(record);
  }

  async listConversationDrafts(
    actor: ReplyDraftActor,
    conversationId: string,
    page: number,
    limit: number,
  ): Promise<DraftPage> {
    const parsedQuery = draftListQuerySchema.safeParse({ page, limit });
    if (!parsedQuery.success) throw new HttpError(400, "Invalid pagination parameters.");
    const context = await this.repository.getContext(actor.tenantId, conversationId);
    if (!context) throw new HttpError(404, "Conversation not found.");
    return this.toPage(
      await this.repository.listConversationDrafts(
        actor.tenantId,
        conversationId,
        parsedQuery.data.page,
        parsedQuery.data.limit,
      ),
      parsedQuery.data.page,
      parsedQuery.data.limit,
    );
  }

  async listDraftVersions(
    actor: ReplyDraftActor,
    draftId: string,
    page: number,
    limit: number,
  ): Promise<DraftPage> {
    const parsedQuery = draftListQuerySchema.safeParse({ page, limit });
    if (!parsedQuery.success) throw new HttpError(400, "Invalid pagination parameters.");
    const result = await this.repository.listDraftVersions(
      actor.tenantId,
      draftId,
      parsedQuery.data.page,
      parsedQuery.data.limit,
    );
    if (!result) throw new HttpError(404, "Reply draft not found.");
    return this.toPage(result, parsedQuery.data.page, parsedQuery.data.limit);
  }

  createFollowUpDraft(
    actor: ReplyDraftActor,
    conversationId: string,
    followUp: NonNullable<ReplyGenerationInput["followUp"]>,
  ) {
    return this.createDraft(
      actor,
      conversationId,
      { tone: "professional" },
      true,
      followUp,
    );
  }

  private assertEligible(context: ReplyDraftContext): void {
    if (context.status === "closed") {
      throw new HttpError(409, "Drafting is unavailable for closed conversations.");
    }
    if (context.status === "needs_review") {
      throw new HttpError(409, "This conversation requires human review.");
    }
    if (context.humanTakeover || context.activeTakeover) {
      throw new HttpError(409, "Human takeover is active for this conversation.");
    }
    if (!context.emailAccount || context.emailAccount.status !== "connected") {
      throw new HttpError(409, "A connected email account is required to draft a reply.");
    }
    if (!context.latestInbound) {
      throw new HttpError(409, "No inbound message is available to answer.");
    }
    if (!context.intelligence) {
      throw new HttpError(409, "Email intelligence analysis is required before drafting.");
    }
    if (
      context.intelligence.escalationRequired ||
      context.intelligence.intent === "unknown" ||
      context.intelligence.intent === "angry_legal"
    ) {
      throw new HttpError(
        409,
        "This message requires human review and cannot be drafted automatically.",
      );
    }
  }

  private toPage(
    result: { drafts: DraftRecord[]; total: number },
    page: number,
    limit: number,
  ): DraftPage {
    return {
      drafts: result.drafts.map(dtoFromRecord),
      pagination: {
        page,
        limit,
        total: result.total,
        totalPages: Math.ceil(result.total / limit),
      },
    };
  }
}
