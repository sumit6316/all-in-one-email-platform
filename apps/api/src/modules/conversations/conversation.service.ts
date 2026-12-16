import { HttpError } from "../../errors/http-error.ts";
import type {
  ConversationContext,
  ConversationRepository,
  ConversationStatus,
} from "./conversation.types.ts";

const allowedFromStatus: Record<ConversationStatus, ConversationStatus[]> = {
  open: ["needs_review", "closed"],
  needs_review: ["open", "closed"],
  closed: ["open", "needs_review"],
};
const conversationStatuses: ConversationStatus[] = ["open", "needs_review", "closed"];

export class ConversationService {
  private readonly repository: ConversationRepository;

  constructor(repository: ConversationRepository) {
    this.repository = repository;
  }

  async updateStatus(
    context: ConversationContext,
    conversationId: string,
    status: ConversationStatus,
  ): Promise<{ conversationId: string; status: ConversationStatus }> {
    const allowedFrom = conversationStatuses.filter((source) =>
      allowedFromStatus[source].includes(status),
    );
    const result = await this.repository.updateStatus(
      context,
      conversationId,
      status,
      allowedFrom,
      new Date(),
    );
    if (result.kind === "notFound") throw new HttpError(404, "Conversation not found.");
    if (result.kind === "invalidActor") {
      throw new HttpError(403, "An active tenant membership is required.");
    }
    if (result.kind === "invalidTransition") {
      throw new HttpError(409, "Conversation status transition is not allowed.");
    }
    if (result.kind !== "updated" && result.kind !== "unchanged") {
      throw new HttpError(409, "Conversation status could not be updated.");
    }
    return { conversationId, status: result.value.status };
  }
}
