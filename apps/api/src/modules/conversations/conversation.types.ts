export type ConversationStatus = "open" | "closed" | "needs_review";
export type ConversationReviewStatus =
  | "needs_review"
  | "approved"
  | "dismissed"
  | "taken_over";
export type ConversationIntent =
  | "interested"
  | "meeting_request"
  | "pricing_question"
  | "faq"
  | "objection"
  | "not_now"
  | "unsubscribe"
  | "bounce"
  | "wrong_person"
  | "neutral"
  | "angry_legal"
  | "unknown";
export type ConversationUrgency = "low" | "normal" | "high" | "urgent";
export type AlertStatus = "pending" | "approved" | "dismissed" | "taken_over";

export interface ConversationContext {
  tenantId: string;
  membershipId: string;
  userId: string;
}

export interface ConversationListQuery {
  page: number;
  limit: number;
  search?: string;
  status?: ConversationStatus;
  intent?: ConversationIntent;
  urgency?: ConversationUrgency;
  leadId?: string;
  assignedMembershipId?: string;
  humanTakeover?: boolean;
  from?: Date;
  to?: Date;
  sortBy: "updatedAt" | "createdAt" | "lastInboundAt";
  sortOrder: "asc" | "desc";
}

export interface ConversationMessageDto {
  id: string;
  conversationId: string;
  direction: "inbound" | "outbound";
  fromEmail: string;
  toEmail: string;
  subject: string;
  body: string;
  sentAt: string;
  status?: "draft" | "sent" | "blocked" | "failed";
}

export interface ConversationDto {
  id: string;
  leadId?: string;
  leadName: string;
  leadEmail: string;
  company: string;
  subject: string;
  status: ConversationStatus;
  reviewStatus: ConversationReviewStatus;
  intent: ConversationIntent;
  confidence: number;
  urgency: ConversationUrgency;
  reason: string;
  summary: string;
  humanTakeover: boolean;
  messages: ConversationMessageDto[];
  suggestedReply: string;
  updatedAt: string;
  lastActivityAt: string;
  assignedMembershipId: string | null;
  assignedMember: { id: string; name: string; email: string } | null;
}

export interface ConversationAlertDto {
  id: string;
  status: AlertStatus;
  intent: ConversationIntent;
  urgency: ConversationUrgency;
  confidence: number | null;
  receivedAt: string;
  createdAt: string;
  resolvedAt: string | null;
  resolvedBy: { id: string; name: string } | null;
}

export interface ConversationDetailsDto {
  conversation: ConversationDto;
  emailAccount: {
    id: string;
    email: string;
    displayName: string | null;
    provider: string;
    status: string;
  } | null;
  activeTakeover: {
    id: string;
    ownerMembershipId: string | null;
    ownerName: string | null;
    startedAt: string;
    reason: string | null;
  } | null;
  alerts: ConversationAlertDto[];
}

export interface ConversationMessagePage {
  messages: ConversationMessageDto[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface ConversationInboxPage {
  conversations: ConversationDto[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface ConversationMessageRecord {
  id: string;
  conversationId: string;
  direction: "inbound" | "outbound";
  fromEmailNormalized: string;
  toEmailNormalized: string;
  subject: string;
  bodyText: string | null;
  status: "draft" | "received" | "sent" | "blocked" | "failed";
  sentAt: Date | null;
  receivedAt: Date | null;
  createdAt: Date;
}

export interface ConversationMemberRecord {
  id: string;
  user: { name: string; emailNormalized: string };
}

export interface ConversationInboxRecord {
  id: string;
  leadId: string | null;
  subject: string;
  status: ConversationStatus;
  reviewStatus: ConversationReviewStatus;
  intent: ConversationIntent;
  intentConfidence: number | { toNumber(): number } | null;
  urgency: ConversationUrgency;
  reason: string | null;
  summary: string | null;
  suggestedReply: string | null;
  humanTakeover: boolean;
  lastInboundAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  lead: {
    id: string;
    name: string;
    emailNormalized: string;
    company: string;
  } | null;
  emailAccount: {
    id: string;
    emailNormalized: string;
    displayName: string | null;
    provider: string;
    status: string;
  } | null;
  assignedMembershipId: string | null;
  assignedMembership: ConversationMemberRecord | null;
  emailMessages: ConversationMessageRecord[];
}

export interface ConversationDetailsRecord extends ConversationInboxRecord {
  emailAccount: NonNullable<ConversationInboxRecord["emailAccount"]> | null;
  humanTakeovers: Array<{
    id: string;
    ownerMembershipId: string | null;
    startedAt: Date;
    reason: string | null;
    ownerMembership: ConversationMemberRecord | null;
  }>;
  alerts: Array<{
    id: string;
    status: AlertStatus;
    intent: ConversationIntent;
    urgency: ConversationUrgency;
    confidence: number | { toNumber(): number } | null;
    receivedAt: Date;
    createdAt: Date;
    resolvedAt: Date | null;
    resolvedByMembership: ConversationMemberRecord | null;
  }>;
}

export type ConversationWriteResult<T> =
  | { kind: "updated"; value: T }
  | { kind: "unchanged"; value: T }
  | { kind: "notFound" }
  | { kind: "invalidActor" }
  | { kind: "invalidTarget" }
  | { kind: "invalidTransition" }
  | { kind: "alreadyActive" }
  | { kind: "notActive" };

export interface ConversationRepository {
  getRecentInbound(tenantId: string): Promise<ConversationMessageRecord[]>;
  list(
    tenantId: string,
    query: ConversationListQuery,
  ): Promise<{ conversations: ConversationInboxRecord[]; total: number }>;
  getById(
    tenantId: string,
    conversationId: string,
  ): Promise<ConversationDetailsRecord | null>;
  getMessages(
    tenantId: string,
    conversationId: string,
    page: number,
    limit: number,
  ): Promise<{ messages: ConversationMessageRecord[]; total: number } | null>;
  getAlerts(
    tenantId: string,
    conversationId: string,
  ): Promise<ConversationDetailsRecord["alerts"] | null>;
  updateStatus(
    context: ConversationContext,
    conversationId: string,
    status: ConversationStatus,
    allowedFrom: ConversationStatus[],
    now: Date,
  ): Promise<ConversationWriteResult<{ status: ConversationStatus }>>;
  updateAssignment(
    context: ConversationContext,
    conversationId: string,
    assignedMembershipId: string | null,
    now: Date,
  ): Promise<
    ConversationWriteResult<{ assignedMembershipId: string | null }>
  >;
  startTakeover(
    context: ConversationContext,
    conversationId: string,
    now: Date,
  ): Promise<ConversationWriteResult<{ takeoverId: string }>>;
  endTakeover(
    context: ConversationContext,
    conversationId: string,
    now: Date,
  ): Promise<ConversationWriteResult<{ takeoverId: string }>>;
}
