import { HttpError } from "../../errors/http-error.ts";
import type { ConversationContext, ConversationRepository } from "./conversation.types.ts";

export class ConversationTakeoverService {
  private readonly repository: ConversationRepository;

  constructor(repository: ConversationRepository) {
    this.repository = repository;
  }

  async start(
    context: ConversationContext,
    conversationId: string,
  ): Promise<{ conversationId: string; takeoverId: string; active: true }> {
    const result = await this.repository.startTakeover(
      context,
      conversationId,
      new Date(),
    );
    if (result.kind === "notFound") throw new HttpError(404, "Conversation not found.");
    if (result.kind === "invalidActor") {
      throw new HttpError(403, "An active tenant membership is required.");
    }
    if (result.kind === "alreadyActive") {
      throw new HttpError(409, "Human takeover is already active.");
    }
    if (result.kind !== "updated" && result.kind !== "unchanged") {
      throw new HttpError(409, "Human takeover could not be started.");
    }
    return { conversationId, takeoverId: result.value.takeoverId, active: true };
  }

  async end(
    context: ConversationContext,
    conversationId: string,
  ): Promise<{ conversationId: string; takeoverId: string; active: false }> {
    const result = await this.repository.endTakeover(
      context,
      conversationId,
      new Date(),
    );
    if (result.kind === "notFound") throw new HttpError(404, "Conversation not found.");
    if (result.kind === "invalidActor") {
      throw new HttpError(403, "An active tenant membership is required.");
    }
    if (result.kind === "notActive") {
      throw new HttpError(409, "Human takeover is not active.");
    }
    if (result.kind !== "updated" && result.kind !== "unchanged") {
      throw new HttpError(409, "Human takeover could not be ended.");
    }
    return { conversationId, takeoverId: result.value.takeoverId, active: false };
  }
}
