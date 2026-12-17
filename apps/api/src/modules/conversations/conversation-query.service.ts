import { HttpError } from "../../errors/http-error.ts";
import type {
  ConversationAlertDto,
  ConversationDetailsDto,
  ConversationDto,
  ConversationInboxPage,
  ConversationListQuery,
  ConversationMessageDto,
  ConversationMessagePage,
  ConversationMessageRecord,
  ConversationRepository,
} from "./conversation.types.ts";

function confidenceValue(value: number | { toNumber(): number } | null): number {
  if (value === null) return 0;
  return typeof value === "number" ? value : value.toNumber();
}

function messageTimestamp(message: ConversationMessageRecord): Date {
  return message.sentAt ?? message.receivedAt ?? message.createdAt;
}

function toMessageDto(
  message: ConversationMessageRecord,
  preview = false,
): ConversationMessageDto {
  const body = message.bodyText ?? "";
  const status =
    message.status === "received" ? undefined : message.status;
  return {
    id: message.id,
    conversationId: message.conversationId,
    direction: message.direction,
    fromEmail: message.fromEmailNormalized,
    toEmail: message.toEmailNormalized,
    subject: message.subject,
    body: preview ? body.slice(0, 280) : body,
    sentAt: messageTimestamp(message).toISOString(),
    ...(status ? { status } : {}),
  };
}

function toConversationDto(record: {
  id: string;
  leadId: string | null;
  subject: string;
  status: ConversationDto["status"];
  reviewStatus: ConversationDto["reviewStatus"];
  intent: ConversationDto["intent"];
  intentConfidence: number | { toNumber(): number } | null;
  urgency: ConversationDto["urgency"];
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
  emailAccount: { emailNormalized: string } | null;
  assignedMembershipId: string | null;
  assignedMembership: {
    id: string;
    user: { name: string; emailNormalized: string };
  } | null;
  emailMessages: ConversationMessageRecord[];
}): ConversationDto {
  const latest = record.emailMessages[0];
  const peerEmail = latest
    ? latest.direction === "inbound"
      ? latest.fromEmailNormalized
      : latest.toEmailNormalized
    : "";
  const lastActivity = [
    record.updatedAt,
    record.lastInboundAt,
    ...(latest ? [messageTimestamp(latest)] : []),
  ].reduce<Date>(
    (current, value) => (value && value > current ? value : current),
    record.createdAt,
  );
  return {
    id: record.id,
    ...(record.leadId ? { leadId: record.leadId } : {}),
    leadName: (record.lead?.name ?? peerEmail) || "Unknown contact",
    leadEmail: record.lead?.emailNormalized ?? peerEmail,
    company: record.lead?.company ?? "",
    subject: record.subject,
    status: record.status,
    reviewStatus: record.reviewStatus,
    intent: record.intent,
    confidence: confidenceValue(record.intentConfidence),
    urgency: record.urgency,
    reason: record.reason ?? "",
    summary: record.summary ?? "",
    humanTakeover: record.humanTakeover,
    messages: latest ? [toMessageDto(latest, true)] : [],
    suggestedReply: record.suggestedReply ?? "",
    updatedAt: record.updatedAt.toISOString(),
    lastActivityAt: lastActivity.toISOString(),
    assignedMembershipId: record.assignedMembershipId,
    assignedMember: record.assignedMembership
      ? {
          id: record.assignedMembership.id,
          name: record.assignedMembership.user.name,
          email: record.assignedMembership.user.emailNormalized,
        }
      : null,
  };
}

function toAlertDto(alert: {
  id: string;
  status: ConversationAlertDto["status"];
  intent: ConversationAlertDto["intent"];
  urgency: ConversationAlertDto["urgency"];
  confidence: number | { toNumber(): number } | null;
  receivedAt: Date;
  createdAt: Date;
  resolvedAt: Date | null;
  resolvedByMembership: {
    id: string;
    user: { name: string; emailNormalized: string };
  } | null;
}): ConversationAlertDto {
  return {
    id: alert.id,
    status: alert.status,
    intent: alert.intent,
    urgency: alert.urgency,
    confidence: alert.confidence === null ? null : confidenceValue(alert.confidence),
    receivedAt: alert.receivedAt.toISOString(),
    createdAt: alert.createdAt.toISOString(),
    resolvedAt: alert.resolvedAt?.toISOString() ?? null,
    resolvedBy: alert.resolvedByMembership
      ? {
          id: alert.resolvedByMembership.id,
          name: alert.resolvedByMembership.user.name,
        }
      : null,
  };
}

export class ConversationQueryService {
  private readonly repository: ConversationRepository;

  constructor(repository: ConversationRepository) {
    this.repository = repository;
  }

  async recentInbound(tenantId: string): Promise<ConversationMessageDto[]> {
    const messages = await this.repository.getRecentInbound(tenantId);
    return messages.map((message) => toMessageDto(message, true));
  }

  async list(tenantId: string, query: ConversationListQuery): Promise<ConversationInboxPage> {
    const result = await this.repository.list(tenantId, query);
    return {
      conversations: result.conversations.map(toConversationDto),
      pagination: {
        page: query.page,
        limit: query.limit,
        total: result.total,
        totalPages: Math.ceil(result.total / query.limit),
      },
    };
  }

  async getById(tenantId: string, conversationId: string): Promise<ConversationDetailsDto> {
    const result = await this.repository.getById(tenantId, conversationId);
    if (!result) throw new HttpError(404, "Conversation not found.");
    const activeTakeover = result.humanTakeovers[0];
    return {
      conversation: toConversationDto(result),
      emailAccount: result.emailAccount
        ? {
            id: result.emailAccount.id,
            email: result.emailAccount.emailNormalized,
            displayName: result.emailAccount.displayName,
            provider: result.emailAccount.provider,
            status: result.emailAccount.status,
          }
        : null,
      activeTakeover: activeTakeover
        ? {
            id: activeTakeover.id,
            ownerMembershipId: activeTakeover.ownerMembershipId,
            ownerName: activeTakeover.ownerMembership?.user.name ?? null,
            startedAt: activeTakeover.startedAt.toISOString(),
            reason: activeTakeover.reason,
          }
        : null,
      alerts: result.alerts.map(toAlertDto),
    };
  }

  async messages(
    tenantId: string,
    conversationId: string,
    page: number,
    limit: number,
  ): Promise<ConversationMessagePage> {
    const result = await this.repository.getMessages(
      tenantId,
      conversationId,
      page,
      limit,
    );
    if (!result) throw new HttpError(404, "Conversation not found.");
    return {
      messages: result.messages.map((message) => toMessageDto(message)),
      pagination: {
        page,
        limit,
        total: result.total,
        totalPages: Math.ceil(result.total / limit),
      },
    };
  }

  async alerts(
    tenantId: string,
    conversationId: string,
  ): Promise<ConversationAlertDto[]> {
    const alerts = await this.repository.getAlerts(tenantId, conversationId);
    if (!alerts) throw new HttpError(404, "Conversation not found.");
    return alerts.map(toAlertDto);
  }
}
