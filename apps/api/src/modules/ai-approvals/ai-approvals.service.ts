import { HttpError } from "../../errors/http-error.ts";
import {
  approvalListQuerySchema,
  requestChangesSchema,
} from "./ai-approvals.validation.ts";
import type {
  ApprovalActor,
  ApprovalRecord,
  ApprovalRepository,
} from "./ai-approvals.types.ts";

export interface ApprovalDto {
  id: string;
  conversationId: string;
  outboundMessageId: string;
  draftVersionId: string;
  status: ApprovalRecord["status"];
  action: ApprovalRecord["action"];
  createdAt: string;
  decidedAt: string | null;
  requestedByMembershipId: string | null;
  decidedByMembershipId: string | null;
  approvedDraftHash: string | null;
  draft: {
    sourceMessageId: string | null;
    versionNumber: number;
    subject: string;
    bodyText: string;
    draftHash: string;
    source: string;
  };
  outbound: {
    status: ApprovalRecord["outboundStatus"];
    recipientEmail: string;
    accountEmail: string;
  };
  conversation: ApprovalRecord["conversation"];
  emailSent: false;
}

function toDto(record: ApprovalRecord): ApprovalDto {
  return {
    id: record.id,
    conversationId: record.conversationId,
    outboundMessageId: record.outboundMessageId,
    draftVersionId: record.draftVersionId,
    status: record.status,
    action: record.action,
    createdAt: record.createdAt.toISOString(),
    decidedAt: record.decidedAt?.toISOString() ?? null,
    requestedByMembershipId: record.requestedByMembershipId,
    decidedByMembershipId: record.decidedByMembershipId,
    approvedDraftHash: record.approvedDraftHash,
    draft: record.draft,
    outbound: {
      status: record.outboundStatus,
      recipientEmail: record.recipientEmail,
      accountEmail: record.emailAccount,
    },
    conversation: record.conversation,
    emailSent: false,
  };
}

export class AiApprovalService {
  private readonly repository: ApprovalRepository;
  private readonly clock: () => Date;

  constructor(
    repository: ApprovalRepository,
    clock: () => Date = () => new Date(),
  ) {
    this.repository = repository;
    this.clock = clock;
  }

  async submit(
    actor: ApprovalActor,
    draftVersionId: string,
    expiresAt?: Date,
  ): Promise<{ approval: ApprovalDto; existing: boolean }> {
    const result = await this.repository.submit(
      actor,
      draftVersionId,
      this.clock(),
      expiresAt,
    );
    if (result.kind === "notFound") throw new HttpError(404, "Reply draft not found.");
    if (result.kind === "blocked") throw new HttpError(409, result.reason);
    return {
      approval: toDto(result.approval),
      existing: result.kind === "existing",
    };
  }

  async decide(
    actor: ApprovalActor,
    approvalId: string,
    action: "approve" | "dismiss",
  ): Promise<{ approval: ApprovalDto; existing: boolean }> {
    const result = await this.repository.decide(
      actor,
      approvalId,
      action,
      this.clock(),
    );
    if (result.kind === "notFound") throw new HttpError(404, "Approval request not found.");
    if (result.kind === "blocked") throw new HttpError(409, result.reason);
    return {
      approval: toDto(result.approval),
      existing: result.kind === "existing",
    };
  }

  async requestChanges(
    actor: ApprovalActor,
    approvalId: string,
    body: unknown,
  ): Promise<{ approval: ApprovalDto }> {
    const parsed = requestChangesSchema.safeParse(body);
    if (!parsed.success) throw new HttpError(400, "Invalid revised reply draft.");
    const result = await this.repository.requestChanges(
      actor,
      approvalId,
      parsed.data,
      this.clock(),
    );
    if (result.kind === "notFound") throw new HttpError(404, "Approval request not found.");
    if (result.kind === "blocked") throw new HttpError(409, result.reason);
    return { approval: toDto(result.approval) };
  }

  async get(actor: ApprovalActor, approvalId: string): Promise<{ approval: ApprovalDto }> {
    const approval = await this.repository.get(actor.tenantId, approvalId);
    if (!approval) throw new HttpError(404, "Approval request not found.");
    return { approval: toDto(approval) };
  }

  async list(
    actor: ApprovalActor,
    query: unknown,
  ): Promise<{
    items: ApprovalDto[];
    pagination: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const parsed = approvalListQuerySchema.safeParse(query);
    if (!parsed.success) throw new HttpError(400, "Invalid approval list query.");
    const result = await this.repository.list(
      actor.tenantId,
      parsed.data.status,
      parsed.data.page,
      parsed.data.limit,
      parsed.data.conversationId,
    );
    return {
      items: result.approvals.map(toDto),
      pagination: {
        page: parsed.data.page,
        limit: parsed.data.limit,
        total: result.total,
        totalPages: Math.ceil(result.total / parsed.data.limit),
      },
    };
  }
}
