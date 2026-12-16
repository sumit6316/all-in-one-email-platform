import { HttpError } from "../../errors/http-error.ts";
import type { ConversationContext, ConversationRepository } from "./conversation.types.ts";

export class ConversationAssignmentService {
  private readonly repository: ConversationRepository;

  constructor(repository: ConversationRepository) {
    this.repository = repository;
  }

  async assign(
    context: ConversationContext,
    conversationId: string,
    membershipId: string | null,
  ): Promise<{ conversationId: string; assignedMembershipId: string | null }> {
    const result = await this.repository.updateAssignment(
      context,
      conversationId,
      membershipId,
      new Date(),
    );
    if (result.kind === "notFound") throw new HttpError(404, "Conversation not found.");
    if (result.kind === "invalidActor") {
      throw new HttpError(403, "An active tenant membership is required.");
    }
    if (result.kind === "invalidTarget") {
      throw new HttpError(404, "Active membership not found.");
    }
    if (result.kind !== "updated" && result.kind !== "unchanged") {
      throw new HttpError(409, "Conversation assignment could not be updated.");
    }
    return { conversationId, assignedMembershipId: result.value.assignedMembershipId };
  }
}
