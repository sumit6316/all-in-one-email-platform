import type {
  ApprovalAction,
  ApprovalRequestStatus,
  OutboundMessageStatus,
} from "../../generated/prisma/client.ts";
import type { IntelligenceActor } from "../ai-intelligence/ai-intelligence.types.ts";

export type ApprovalActor = Extract<
  IntelligenceActor,
  { actorType: "user" }
>;

export interface ApprovalRecord {
  id: string;
  tenantId: string;
  conversationId: string;
  outboundMessageId: string;
  draftVersionId: string;
  status: ApprovalRequestStatus;
  action: ApprovalAction | null;
  approvedDraftHash: string | null;
  requestedByMembershipId: string | null;
  decidedByMembershipId: string | null;
  createdAt: Date;
  decidedAt: Date | null;
  outboundStatus: OutboundMessageStatus;
  recipientEmail: string;
  emailAccount: string;
  draft: {
    sourceMessageId: string | null;
    versionNumber: number;
    subject: string;
    bodyText: string;
    draftHash: string;
    source: string;
  };
  conversation: {
    status: string;
    intent: string;
    urgency: string;
    lead: {
      name: string;
      company: string;
    } | null;
  };
}

export interface ApprovalPage {
  items: ApprovalRecord[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export type ApprovalMutationResult =
  | { kind: "changed"; approval: ApprovalRecord }
  | { kind: "existing"; approval: ApprovalRecord }
  | { kind: "notFound" }
  | { kind: "blocked"; reason: string };

export interface ApprovalRepository {
  submit(
    actor: ApprovalActor,
    draftVersionId: string,
    now: Date,
    expiresAt?: Date,
  ): Promise<ApprovalMutationResult>;
  decide(
    actor: ApprovalActor,
    approvalId: string,
    action: "approve" | "dismiss",
    now: Date,
  ): Promise<ApprovalMutationResult>;
  requestChanges(
    actor: ApprovalActor,
    approvalId: string,
    changes: { subject: string; bodyText: string },
    now: Date,
  ): Promise<ApprovalMutationResult>;
  get(tenantId: string, approvalId: string): Promise<ApprovalRecord | null>;
  list(
    tenantId: string,
    status: ApprovalRequestStatus | undefined,
    page: number,
    limit: number,
    conversationId?: string,
  ): Promise<{ approvals: ApprovalRecord[]; total: number }>;
}
