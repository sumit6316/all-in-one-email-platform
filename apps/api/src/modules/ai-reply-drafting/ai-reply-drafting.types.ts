import type {
  AiExecutionStatus,
  ConversationStatus,
  DraftSource,
  EmailAccountStatus,
  EmailMessageDirection,
  EmailMessageStatus,
} from "../../generated/prisma/client.ts";
import type { IntelligenceActor } from "../ai-intelligence/ai-intelligence.types.ts";

export type ReplyTone = "professional" | "friendly" | "concise" | "formal";

export type ReplyDraftActor = Extract<
  IntelligenceActor,
  { actorType: "user" }
>;

export interface ReplyMessageContext {
  id: string;
  direction: EmailMessageDirection;
  fromEmailNormalized: string;
  toEmailNormalized: string;
  subject: string;
  bodyText: string | null;
  status: EmailMessageStatus;
  receivedAt: Date | null;
  sentAt: Date | null;
  createdAt: Date;
}

export interface ReplyKnowledgeContext {
  chunkId: string;
  entryId: string;
  revisionId: string;
  version: number;
  title: string;
  sourceType: string;
  sourceUrl: string | null;
  sourceLocator: string | null;
  content: string;
  score: number;
}

export interface ReplyIntelligenceContext {
  intent: string;
  sentiment: string;
  urgency: string;
  leadIntent: string;
  escalationRequired: boolean;
  confidence: number;
  explanation: string;
}

export interface ReplyDraftContext {
  tenantId: string;
  conversationId: string;
  status: ConversationStatus;
  intent: string;
  urgency: string;
  summary: string | null;
  humanTakeover: boolean;
  activeTakeover: boolean;
  lead: {
    name: string;
    email: string;
    company: string;
    role: string | null;
  } | null;
  emailAccount: {
    id: string;
    email: string;
    status: EmailAccountStatus;
  } | null;
  latestInbound: ReplyMessageContext | null;
  history: ReplyMessageContext[];
  intelligence: ReplyIntelligenceContext | null;
}

export interface ReplyCitation {
  chunkId: string;
  entryId: string;
  revisionId: string;
  version: number;
  title: string;
  sourceType: string;
  sourceUrl: string | null;
  sourceLocator: string | null;
  score: number;
}

export interface ReplyGenerationInput {
  tone: ReplyTone;
  followUp?: {
    step: number;
    previousOutboundSubject: string;
    previousOutboundBody: string;
    previousOutboundAt: string;
  };
  conversation: {
    intent: string;
    urgency: string;
    summary: string | null;
    history: Array<{
      direction: EmailMessageDirection;
      from: string;
      to: string;
      subject: string;
      bodyText: string;
    }>;
  };
  lead: {
    name: string;
    company: string;
    role: string | null;
  } | null;
  latestMessage: {
    from: string;
    subject: string;
    bodyText: string;
  };
  intelligence: Pick<
    ReplyIntelligenceContext,
    "intent" | "sentiment" | "urgency" | "leadIntent" | "confidence"
  >;
  approvedKnowledge: Array<{
    chunkId: string;
    title: string;
    sourceType: string;
    sourceUrl: string | null;
    version: number;
    content: string;
  }>;
}

export interface ReplyGenerationOutput {
  subject: string;
  bodyText: string;
  suggestedGreeting: string | null;
  suggestedClosing: string | null;
  usedSourceChunkIds: string[];
  explanation: string;
  warnings: string[];
  requiresHumanInput: boolean;
}

export interface ReplyGenerationProvider {
  readonly model: string;
  generate(input: ReplyGenerationInput): Promise<unknown>;
}

export interface ReplyKnowledgeRetriever {
  retrieve(
    tenantId: string,
    query: string,
    limit?: number,
  ): Promise<{
    hasRelevantContext: boolean;
    noRelevantContext: boolean;
    results: ReplyKnowledgeContext[];
  }>;
}

export interface DraftRecord {
  id: string;
  tenantId: string;
  conversationId: string;
  sourceMessageId: string | null;
  versionNumber: number;
  subject: string;
  bodyText: string;
  draftHash: string;
  source: DraftSource;
  createdAt: Date;
  model: string | null;
  status: AiExecutionStatus | null;
  metadata: unknown;
}

export interface DraftDto {
  id: string;
  conversationId: string;
  sourceMessageId: string | null;
  versionNumber: number;
  subject: string;
  bodyText: string;
  draftHash: string;
  source: DraftSource;
  createdAt: string;
  model: string | null;
  status: "draft";
  explanation: string | null;
  warnings: string[];
  requiresHumanInput: boolean;
  knowledgeContext: "relevant";
  sourceReferences: ReplyCitation[];
}

export type DraftClaim =
  | {
      kind: "claimed";
      executionId: string;
      inputHash: string;
      claimToken: string;
    }
  | { kind: "existing"; draft: DraftRecord }
  | { kind: "running" }
  | { kind: "blocked"; reason: string }
  | { kind: "notFound" };

export interface ReplyDraftRepository {
  getContext(
    tenantId: string,
    conversationId: string,
  ): Promise<ReplyDraftContext | null>;
  beginDraft(input: {
    actor: ReplyDraftActor;
    conversationId: string;
    sourceMessageId: string;
    correlationId: string;
    inputHash: string;
    model: string;
    tone: ReplyTone;
    now: Date;
  }): Promise<DraftClaim>;
  saveDraft(input: {
    actor: ReplyDraftActor;
    executionId: string;
    claimToken: string;
    conversationId: string;
    sourceMessageId: string;
    inputHash: string;
    model: string;
    tone: ReplyTone;
    generated: ReplyGenerationOutput;
    citations: ReplyCitation[];
    now: Date;
  }): Promise<DraftRecord | { kind: "blocked"; reason: string }>;
  failDraft(input: {
    actor: ReplyDraftActor;
    executionId: string;
    claimToken: string;
    safeErrorCode: string;
    now: Date;
  }): Promise<void>;
  getDraft(tenantId: string, draftId: string): Promise<DraftRecord | null>;
  listConversationDrafts(
    tenantId: string,
    conversationId: string,
    page: number,
    limit: number,
  ): Promise<{ drafts: DraftRecord[]; total: number }>;
  listDraftVersions(
    tenantId: string,
    draftId: string,
    page: number,
    limit: number,
  ): Promise<{ drafts: DraftRecord[]; total: number } | null>;
}

export interface DraftPage {
  drafts: DraftDto[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}
