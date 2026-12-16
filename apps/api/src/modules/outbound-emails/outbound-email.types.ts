export interface OutboundActor {
  tenantId: string;
  membershipId: string;
  userId: string;
}

export type OutboundMessageStatus =
  | "draft"
  | "pending_approval"
  | "approved"
  | "blocked"
  | "sending"
  | "submission_unknown"
  | "retry_pending"
  | "provider_submitted"
  | "delivered"
  | "failed"
  | "cancelled";

export interface OutboundEmailCandidate {
  id: string;
  tenantId: string;
  conversationId: string;
  emailMessageId: string;
  draftVersionId: string;
  emailAccountId: string;
  recipientEmailNormalized: string;
  status: OutboundMessageStatus;
  providerMessageId: string | null;
  submittedAt: Date | null;
  retryCount: number;
  nextRetryAt: Date | null;
  blockedReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  emailAccount: {
    emailNormalized: string;
    provider: string;
    status: string;
  };
  draftVersion: {
    sourceMessageId: string | null;
    subject: string;
    bodyText: string;
    draftHash: string;
  };
  emailMessage: {
    id: string;
    emailAccountId: string | null;
    direction: string;
    fromEmailNormalized: string;
    toEmailNormalized: string;
    subject: string;
    bodyText: string | null;
    providerThreadId: string | null;
    status: string;
  };
  sourceMessage: {
    id: string;
    emailAccountId: string | null;
    fromEmailNormalized: string;
    direction: string;
    status: string;
    providerMessageId: string | null;
    providerThreadId: string | null;
  } | null;
  approvalRequest: {
    status: string;
    action: string | null;
    approvedDraftHash: string | null;
    expiresAt: Date | null;
  } | null;
  conversation: {
    emailAccountId: string | null;
    status: string;
    humanTakeover: boolean;
    providerThreadId: string | null;
    activeTakeover: boolean;
  };
}

export interface OutboundMessageSummary {
  id: string;
  conversationId: string;
  emailAccountId: string;
  recipientEmail: string;
  status: OutboundMessageStatus;
  providerMessageId: string | null;
  lastProviderResponseCode: string | null;
  submittedAt: string | null;
  retryCount: number;
  nextRetryAt: string | null;
  blockedReason: string | null;
  subject: string;
  createdAt: string;
  updatedAt: string;
}

export interface OutboundListQuery {
  status?: OutboundMessageStatus;
  conversationId?: string;
  page: number;
  limit: number;
}

export type OutboundClaimResult =
  | { kind: "claimed"; message: OutboundEmailCandidate }
  | { kind: "alreadySubmitted"; message: OutboundEmailCandidate }
  | { kind: "notFound" }
  | { kind: "blocked"; reason: string; safeCode: string }
  | { kind: "conflict"; reason: string };

export type OutboundFailureKind =
  | "retry_pending"
  | "submission_unknown"
  | "failed"
  | "scope_required";

export interface OutboundRepository {
  getForSend(tenantId: string, messageId: string): Promise<OutboundEmailCandidate | null>;
  getSummary(tenantId: string, messageId: string): Promise<OutboundMessageSummary | null>;
  list(
    tenantId: string,
    query: OutboundListQuery,
  ): Promise<{ messages: OutboundMessageSummary[]; total: number }>;
  claim(
    actor: OutboundActor,
    messageId: string,
    now: Date,
    mode: "send" | "retry",
  ): Promise<OutboundClaimResult>;
  markSubmitted(
    actor: OutboundActor,
    messageId: string,
    provider: { messageId: string; threadId: string },
    now: Date,
  ): Promise<void>;
  markFailure(
    actor: OutboundActor,
    messageId: string,
    failure: {
      kind: OutboundFailureKind;
      safeCode: string;
      retryAt?: Date;
      providerResponseCode?: string;
    },
    now: Date,
  ): Promise<void>;
  beginReconciliation(
    actor: OutboundActor,
    messageId: string,
    now: Date,
    staleBefore: Date,
  ): Promise<OutboundClaimResult>;
}
