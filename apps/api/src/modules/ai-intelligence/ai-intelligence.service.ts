import { createHash, randomUUID } from "node:crypto";
import { HttpError } from "../../errors/http-error.ts";
import { logger } from "../../logger.ts";
import type {
  ClassifierInput,
  IntelligenceActor,
  IntelligenceAnalysisDto,
  IntelligenceAnalysisRecord,
  IntelligenceClassifier,
  IntelligenceConversationHistory,
  IntelligenceRepository,
  IntelligenceResult,
} from "./ai-intelligence.types.ts";
import {
  INTELLIGENCE_PROMPT_VERSION,
} from "./ai-intelligence.types.ts";
import {
  intelligenceClassificationSchema,
  persistedResultMetadataSchema,
} from "./ai-intelligence.validation.ts";
import {
  createSafeFallback,
  enforceEscalation,
  MAX_CLASSIFIER_INPUT_CHARACTERS,
  sourceTextForEvidence,
  validateEntityEvidence,
} from "./escalation-rules.service.ts";
import { IntelligenceProviderError } from "./gemini-classifier.provider.ts";

class InvalidClassifierOutputError extends Error {
  constructor() {
    super("invalid_classifier_output");
    this.name = "InvalidClassifierOutputError";
  }
}

function deterministicCorrelationId(
  tenantId: string,
  messageId: string,
  model: string,
): string {
  const bytes = createHash("sha256")
    .update(
      `${tenantId}:${messageId}:${model}:${INTELLIGENCE_PROMPT_VERSION}`,
      "utf8",
    )
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function classifierInput(input: {
  from: string;
  subject: string;
  bodyText: string | null;
}): ClassifierInput {
  const from = input.from.slice(0, 320);
  const subject = input.subject.slice(0, 500);
  const remaining = Math.max(
    0,
    MAX_CLASSIFIER_INPUT_CHARACTERS - from.length - subject.length - 32,
  );
  return {
    from,
    subject,
    bodyText: (input.bodyText ?? "").slice(0, remaining),
  };
}

function classificationFromMetadata(metadata: unknown): IntelligenceResult | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return null;
  }
  const envelope = (metadata as Record<string, unknown>).result;
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) {
    return null;
  }
  const persisted = persistedResultMetadataSchema.safeParse(envelope);
  if (!persisted.success) return null;
  const result = envelope as Record<string, unknown>;
  const classification = intelligenceClassificationSchema.safeParse({
    intent: result.intent,
    sentiment: result.sentiment,
    urgency: result.urgency,
    leadIntent: result.leadIntent,
    entities: result.entities,
    escalationRequired: result.escalationRequired,
    escalationReason: result.escalationReason,
    confidence: result.confidence,
    explanation: result.explanation,
  });
  if (!classification.success) return null;
  return {
    ...classification.data,
    provider: persisted.data.provider,
    model: persisted.data.model,
    promptVersion: persisted.data.promptVersion,
    analyzedAt: persisted.data.analyzedAt,
    fallback: persisted.data.fallback,
  };
}

function toDto(record: IntelligenceAnalysisRecord): IntelligenceAnalysisDto {
  return {
    id: record.id,
    conversationId: record.conversationId,
    emailMessageId: record.emailMessageId,
    provider: "gemini",
    model: record.model,
    status: record.status,
    safeErrorCode: record.safeErrorCode,
    createdAt: record.createdAt.toISOString(),
    startedAt: record.startedAt.toISOString(),
    completedAt: record.completedAt?.toISOString() ?? null,
    result: classificationFromMetadata(record.resultMetadata),
  };
}

function safeErrorCode(error: unknown): string {
  if (error instanceof IntelligenceProviderError) return error.code;
  if (error instanceof InvalidClassifierOutputError) {
    return "invalid_classifier_output";
  }
  return "classifier_processing_error";
}

export class AiIntelligenceService {
  private readonly repository: IntelligenceRepository;
  private readonly classifier: IntelligenceClassifier;

  constructor(
    repository: IntelligenceRepository,
    classifier: IntelligenceClassifier,
  ) {
    this.repository = repository;
    this.classifier = classifier;
  }

  async analyze(
    actor: IntelligenceActor,
    messageId: string,
    explicitReanalysis = false,
  ): Promise<{ analysis: IntelligenceAnalysisDto; processing: boolean }> {
    const now = new Date();
    const claim = await this.repository.claimAnalysis({
      actor,
      messageId,
      model: this.classifier.model,
      correlationId: explicitReanalysis
        ? randomUUID()
        : deterministicCorrelationId(
            actor.tenantId,
            messageId,
            this.classifier.model,
          ),
      now,
    });
    if (claim.kind === "notFound") {
      throw new HttpError(404, "Inbound message not found.");
    }
    if (claim.kind === "existing") {
      return { analysis: toDto(claim.analysis), processing: false };
    }
    if (claim.kind === "running") {
      return { analysis: toDto(claim.analysis), processing: true };
    }

    const sourceText = sourceTextForEvidence({
      from: claim.message.fromEmailNormalized,
      subject: claim.message.subject,
      bodyText: claim.message.bodyText,
    });
    let failed = false;
    let errorCode: string | null = null;
    let classification: IntelligenceResult;
    const providerInput = classifierInput({
      from: claim.message.fromEmailNormalized,
      subject: claim.message.subject,
      bodyText: claim.message.bodyText,
    });

    if (!providerInput.subject.trim() && !providerInput.bodyText.trim()) {
      failed = true;
      errorCode = "message_body_unavailable";
      classification = createSafeFallback({
        provider: "gemini",
        model: this.classifier.model,
        analyzedAt: now,
      });
    } else {
      try {
        const output = await this.classifier.classify(providerInput);
        const parsed = intelligenceClassificationSchema.safeParse(output);
        if (!parsed.success || !validateEntityEvidence(parsed.data, sourceText)) {
          throw new InvalidClassifierOutputError();
        }
        classification = {
          ...enforceEscalation(parsed.data, sourceText),
          provider: "gemini",
          model: this.classifier.model,
          promptVersion: INTELLIGENCE_PROMPT_VERSION,
          analyzedAt: now.toISOString(),
          fallback: false,
        };
      } catch (error) {
        failed = true;
        errorCode = safeErrorCode(error);
        logger.warn(
          { analysisId: claim.executionId, safeErrorCode: errorCode },
          "AI intelligence used conservative fallback",
        );
        classification = createSafeFallback({
          provider: "gemini",
          model: this.classifier.model,
          analyzedAt: now,
        });
      }
    }

    const completed = await this.repository.completeAnalysis({
      actor,
      executionId: claim.executionId,
      inputHash: claim.inputHash,
      result: classification,
      failed,
      safeErrorCode: errorCode,
      now: new Date(),
    });
    return { analysis: toDto(completed), processing: false };
  }

  async reanalyze(
    actor: IntelligenceActor,
    analysisId: string,
  ): Promise<{ analysis: IntelligenceAnalysisDto; processing: boolean }> {
    const messageId = await this.repository.getAnalysisMessage(
      actor.tenantId,
      analysisId,
    );
    if (!messageId) {
      throw new HttpError(404, "Intelligence analysis not found.");
    }
    return this.analyze(actor, messageId, true);
  }

  async get(
    tenantId: string,
    analysisId: string,
  ): Promise<IntelligenceAnalysisDto> {
    const record = await this.repository.getAnalysis(tenantId, analysisId);
    if (!record) {
      throw new HttpError(404, "Intelligence analysis not found.");
    }
    return toDto(record);
  }

  async history(
    tenantId: string,
    conversationId: string,
    page: number,
    limit: number,
  ): Promise<IntelligenceConversationHistory> {
    const result = await this.repository.listConversationAnalyses(
      tenantId,
      conversationId,
      page,
      limit,
    );
    return {
      analyses: result.analyses.map(toDto),
      pagination: {
        page,
        limit,
        total: result.total,
        totalPages: Math.ceil(result.total / limit),
      },
    };
  }
}
