import type { ConversationContext, ConversationDto } from "../conversations/conversation.types.ts";

export type AlertStatus = "pending" | "approved" | "dismissed" | "taken_over";
export type AlertAction = "approve" | "edit" | "dismiss" | "takeover";

export interface AlertListQuery {
  status?: AlertStatus;
  page: number;
  limit: number;
}

export interface AlertRecord {
  id: string;
  conversationId: string;
  leadId: string | null;
  status: AlertStatus;
  intent: string;
  confidence: number | null;
  urgency: string;
  reason: string;
  preview: string | null;
  draft: string | null;
  receivedAt: Date;
  resolvedAt: Date | null;
  conversation: {
    subject: string;
    humanTakeover: boolean;
    suggestedReply: string | null;
  };
  lead: { name: string; emailNormalized: string; company: string } | null;
}

export interface AlertActionRecord {
  id: string;
  conversationId: string;
  status: AlertStatus;
}

export interface AlertRepository {
  list(
    tenantId: string,
    query: AlertListQuery,
  ): Promise<{ alerts: AlertRecord[]; total: number }>;
  getActionRecord(tenantId: string, alertId: string): Promise<AlertActionRecord | null>;
  dismiss(
    tenantId: string,
    alertId: string,
    membershipId: string,
    now: Date,
  ): Promise<"notFound" | "conflict" | "updated">;
  getById(tenantId: string, alertId: string): Promise<AlertRecord | null>;
}

export interface AlertDto {
  id: string;
  conversationId: string;
  leadId?: string;
  leadName: string;
  leadEmail: string;
  company: string;
  intent: string;
  confidence: number;
  reason: string;
  subject: string;
  preview: string;
  suggestedReply: string;
  receivedAt: string;
  status: "needs_review" | "approved" | "dismissed" | "taken_over";
  humanTakeover: boolean;
  urgent: boolean;
}

export interface AlertActionContext extends ConversationContext {}

export interface AlertActionResult {
  ok: true;
  alert: AlertDto;
  conversation: ConversationDto;
}
