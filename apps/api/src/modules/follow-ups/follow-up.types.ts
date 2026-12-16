import type { FollowUpStatus } from "../../generated/prisma/client.ts";

export interface FollowUpActor {
  tenantId: string;
  membershipId: string;
  userId: string;
}

export interface FollowUpStep {
  delayMinutes: number;
}

export interface FollowUpConditions {
  conversationStatuses?: Array<"open" | "needs_review">;
  intents?: Array<
    | "interested" | "meeting_request" | "pricing_question" | "faq" | "objection"
    | "not_now" | "unsubscribe" | "bounce" | "wrong_person" | "neutral"
    | "angry_legal" | "unknown"
  >;
  leadStatuses?: Array<"new" | "contacted" | "replied" | "interested" | "unsubscribed" | "bounced">;
}

export interface FollowUpBusinessHours {
  weekdays: number[];
  start: string;
  end: string;
}

export interface FollowUpSequenceInput {
  name: string;
  description?: string;
  maxFollowUps: number;
  steps: FollowUpStep[];
  conditions?: FollowUpConditions;
  businessHours?: FollowUpBusinessHours;
  timeZoneOverride?: string;
}

export interface FollowUpSequenceRecord extends Omit<FollowUpSequenceInput, "timeZoneOverride"> {
  id: string;
  tenantId: string;
  active: boolean;
  version: number;
  timeZoneOverride: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface FollowUpRecord {
  id: string;
  conversationId: string;
  leadId: string;
  sequenceId: string | null;
  sequenceStep: number | null;
  status: FollowUpStatus;
  scheduledFor: Date;
  draftVersionId: string | null;
  outboundMessageId: string | null;
  attemptCount: number;
  cancellationReason: string | null;
  cancelledAt: Date | null;
  sentAt: Date | null;
  createdAt: Date;
}

export interface FollowUpPage<T> {
  items: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface FollowUpRepository {
  updateTenantTimeZone(actor: FollowUpActor, timeZone: string, now: Date): Promise<string>;
  createSequence(
    actor: FollowUpActor,
    input: FollowUpSequenceInput,
    now: Date,
  ): Promise<FollowUpSequenceRecord>;
  listSequences(tenantId: string, page: number, limit: number): Promise<FollowUpPage<FollowUpSequenceRecord>>;
  getSequence(tenantId: string, sequenceId: string): Promise<FollowUpSequenceRecord | null>;
  updateSequence(
    actor: FollowUpActor,
    sequenceId: string,
    input: FollowUpSequenceInput,
    now: Date,
  ): Promise<FollowUpSequenceRecord | null>;
  setSequenceActive(
    actor: FollowUpActor,
    sequenceId: string,
    active: boolean,
    now: Date,
  ): Promise<FollowUpSequenceRecord | null>;
  deleteSequence(actor: FollowUpActor, sequenceId: string, now: Date): Promise<boolean>;
  listFollowUps(
    tenantId: string,
    query: { page: number; limit: number; status?: FollowUpStatus; conversationId?: string },
  ): Promise<FollowUpPage<FollowUpRecord>>;
  listConversationFollowUps(
    tenantId: string,
    conversationId: string,
    page: number,
    limit: number,
  ): Promise<FollowUpPage<FollowUpRecord>>;
  listHistory(
    tenantId: string,
    page: number,
    limit: number,
  ): Promise<FollowUpPage<FollowUpRecord>>;
  cancel(actor: FollowUpActor, followUpId: string, now: Date): Promise<FollowUpRecord | null>;
  reschedule(
    actor: FollowUpActor,
    followUpId: string,
    scheduledFor: Date,
    now: Date,
  ): Promise<FollowUpRecord | null>;
}
