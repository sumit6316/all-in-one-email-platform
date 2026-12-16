import { HttpError } from "../../errors/http-error.ts";
import type { ConversationQueryService } from "../conversations/conversation-query.service.ts";
import type { ConversationTakeoverService } from "../conversations/conversation-takeover.service.ts";
import type {
  AlertAction,
  AlertActionContext,
  AlertActionResult,
  AlertDto,
  AlertListQuery,
  AlertRepository,
} from "./alert.types.ts";
import { alertActionSchema, alertIdSchema, alertListQuerySchema } from "./alert.validation.ts";

function toDto(record: NonNullable<Awaited<ReturnType<AlertRepository["getById"]>>>): AlertDto {
  return {
    id: record.id,
    conversationId: record.conversationId,
    ...(record.leadId ? { leadId: record.leadId } : {}),
    leadName: record.lead?.name ?? "Unknown contact",
    leadEmail: record.lead?.emailNormalized ?? "",
    company: record.lead?.company ?? "",
    intent: record.intent,
    confidence: record.confidence ?? 0,
    reason: record.reason,
    subject: record.conversation.subject,
    preview: record.preview ?? "",
    suggestedReply: record.draft ?? record.conversation.suggestedReply ?? "",
    receivedAt: record.receivedAt.toISOString(),
    status: record.status === "pending" ? "needs_review" : record.status,
    humanTakeover: record.conversation.humanTakeover,
    urgent: record.urgency === "high" || record.urgency === "urgent",
  };
}

export class AlertService {
  private readonly repository: AlertRepository;
  private readonly takeover: Pick<ConversationTakeoverService, "start">;
  private readonly conversations: Pick<ConversationQueryService, "getById">;
  private readonly clock: () => Date;

  constructor(
    repository: AlertRepository,
    takeover: Pick<ConversationTakeoverService, "start">,
    conversations: Pick<ConversationQueryService, "getById">,
    clock: () => Date = () => new Date(),
  ) {
    this.repository = repository;
    this.takeover = takeover;
    this.conversations = conversations;
    this.clock = clock;
  }

  async list(tenantId: string, input: unknown) {
    const parsed = alertListQuerySchema.safeParse(input);
    if (!parsed.success) throw new HttpError(400, "Invalid alert list query.");
    const query: AlertListQuery = parsed.data;
    const result = await this.repository.list(tenantId, query);
    return {
      alerts: result.alerts.map(toDto),
      pagination: {
        page: query.page,
        limit: query.limit,
        total: result.total,
        totalPages: Math.ceil(result.total / query.limit),
      },
    };
  }

  async action(
    context: AlertActionContext,
    alertIdInput: unknown,
    input: unknown,
  ): Promise<AlertActionResult> {
    const parsedId = alertIdSchema.safeParse(alertIdInput);
    if (!parsedId.success) throw new HttpError(400, "Invalid alert identifier.");
    const parsedAction = alertActionSchema.safeParse(input);
    if (!parsedAction.success) throw new HttpError(400, "Invalid alert action.");
    const alertId = parsedId.data;
    const action: AlertAction = parsedAction.data.action;
    const existing = await this.repository.getActionRecord(context.tenantId, alertId);
    if (!existing) throw new HttpError(404, "Alert not found.");

    if (action === "takeover") {
      if (existing.status !== "pending") throw new HttpError(409, "Alert is no longer pending.");
      await this.takeover.start(context, existing.conversationId);
    } else if (action === "dismiss") {
      const result = await this.repository.dismiss(
        context.tenantId,
        alertId,
        context.membershipId,
        this.clock(),
      );
      if (result === "notFound") throw new HttpError(404, "Alert not found.");
      if (result === "conflict") {
        throw new HttpError(409, "The alert or its related approval changed; no action was applied.");
      }
    } else {
      throw new HttpError(
        409,
        "No unambiguous immutable draft/approval is linked to this alert; no action was applied.",
      );
    }

    const [alert, conversation] = await Promise.all([
      this.repository.getById(context.tenantId, alertId),
      this.conversations.getById(context.tenantId, existing.conversationId),
    ]);
    if (!alert) throw new HttpError(404, "Alert not found.");
    return { ok: true, alert: toDto(alert), conversation: conversation.conversation };
  }
}
