import type { AiExecutionStatus } from "../../generated/prisma/client.ts";

export const INTELLIGENCE_PROMPT_VERSION = "email-intelligence-v1";

export type IntelligenceIntent =
  | "meeting_request"
  | "faq"
  | "objection"
  | "angry_legal"
  | "unknown";
export type IntelligenceSentiment = "positive" | "neutral" | "negative" | "mixed";
export type IntelligenceUrgency = "low" | "medium" | "high" | "critical";
export type IntelligenceLeadIntent =
  | "high"
  | "medium"
  | "low"
  | "not_applicable";
export type IntelligenceEntityType =
  | "person"
  | "organization"
  | "email"
  | "phone"
  | "date"
  | "deadline"
  | "meeting_preference"
  | "product_service"
  | "customer_requirement";

export interface ExtractedIntelligenceEntity {
  type: IntelligenceEntityType;
  value: string;
  evidence: string;
}

export interface IntelligenceClassification {
  intent: IntelligenceIntent;
  sentiment: IntelligenceSentiment;
  urgency: IntelligenceUrgency;
  leadIntent: IntelligenceLeadIntent;
  entities: ExtractedIntelligenceEntity[];
  escalationRequired: boolean;
  escalationReason: string | null;
  confidence: number;
  explanation: string;
}

export interface IntelligenceResult extends IntelligenceClassification {
  provider: "gemini";
  model: string;
  promptVersion: string;
  analyzedAt: string;
  fallback: boolean;
}

export type IntelligenceActor =
  | {
      tenantId: string;
      actorType: "user";
      membershipId: string;
      userId: string;
    }
  | {
      tenantId: string;
      actorType: "worker";
      actorId: "ai-intelligence";
    };

export interface IntelligenceMessageContext {
  id: string;
  conversationId: string;
  fromEmailNormalized: string;
  subject: string;
  bodyText: string | null;
  receivedAt: Date | null;
  conversation: {
    id: string;
    leadId: string | null;
    status: "open" | "closed" | "needs_review";
    humanTakeover: boolean;
    lastInboundAt: Date | null;
  };
}

export interface IntelligenceAnalysisRecord {
  id: string;
  tenantId: string;
  conversationId: string | null;
  emailMessageId: string | null;
  model: string;
  status: AiExecutionStatus;
  safeErrorCode: string | null;
  createdAt: Date;
  startedAt: Date;
  completedAt: Date | null;
  resultMetadata: unknown;
}

export type IntelligenceClaim =
  | {
      kind: "claimed";
      executionId: string;
      inputHash: string;
      message: IntelligenceMessageContext;
    }
  | { kind: "existing"; analysis: IntelligenceAnalysisRecord }
  | { kind: "running"; analysis: IntelligenceAnalysisRecord }
  | { kind: "notFound" };

export interface IntelligenceRepository {
  claimAnalysis(input: {
    actor: IntelligenceActor;
    messageId: string;
    model: string;
    correlationId: string;
    now: Date;
  }): Promise<IntelligenceClaim>;
  completeAnalysis(input: {
    actor: IntelligenceActor;
    executionId: string;
    inputHash: string;
    result: IntelligenceResult;
    failed: boolean;
    safeErrorCode: string | null;
    now: Date;
  }): Promise<IntelligenceAnalysisRecord>;
  getAnalysis(
    tenantId: string,
    analysisId: string,
  ): Promise<IntelligenceAnalysisRecord | null>;
  listConversationAnalyses(
    tenantId: string,
    conversationId: string,
    page: number,
    limit: number,
  ): Promise<{ analyses: IntelligenceAnalysisRecord[]; total: number }>;
  getAnalysisMessage(
    tenantId: string,
    analysisId: string,
  ): Promise<string | null>;
}

export interface ClassifierInput {
  from: string;
  subject: string;
  bodyText: string;
}

export interface IntelligenceClassifier {
  readonly model: string;
  classify(input: ClassifierInput): Promise<unknown>;
}

export interface IntelligenceAnalysisDto {
  id: string;
  conversationId: string | null;
  emailMessageId: string | null;
  provider: "gemini";
  model: string;
  status: AiExecutionStatus;
  safeErrorCode: string | null;
  createdAt: string;
  startedAt: string;
  completedAt: string | null;
  result: IntelligenceResult | null;
}

export interface IntelligenceConversationHistory {
  analyses: IntelligenceAnalysisDto[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

