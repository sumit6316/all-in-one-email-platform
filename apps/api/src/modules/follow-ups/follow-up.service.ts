import { HttpError } from "../../errors/http-error.ts";
import type { FollowUpStatus } from "../../generated/prisma/client.ts";
import type {
  FollowUpActor,
  FollowUpRepository,
  FollowUpSequenceInput,
} from "./follow-up.types.ts";

export class FollowUpService {
  private readonly repository: FollowUpRepository;
  private readonly clock: () => Date;

  constructor(repository: FollowUpRepository, clock: () => Date = () => new Date()) {
    this.repository = repository;
    this.clock = clock;
  }

  updateTenantTimeZone(actor: FollowUpActor, timeZone: string) {
    return this.repository.updateTenantTimeZone(actor, timeZone, this.clock());
  }

  createSequence(actor: FollowUpActor, input: FollowUpSequenceInput) {
    return this.repository.createSequence(actor, input, this.clock());
  }

  listSequences(tenantId: string, page: number, limit: number) {
    return this.repository.listSequences(tenantId, page, limit);
  }

  async getSequence(tenantId: string, sequenceId: string) {
    const sequence = await this.repository.getSequence(tenantId, sequenceId);
    if (!sequence) throw new HttpError(404, "Follow-up sequence not found.");
    return sequence;
  }

  async updateSequence(
    actor: FollowUpActor,
    sequenceId: string,
    input: FollowUpSequenceInput,
  ) {
    const sequence = await this.repository.updateSequence(actor, sequenceId, input, this.clock());
    if (!sequence) throw new HttpError(404, "Follow-up sequence not found.");
    return sequence;
  }

  async setSequenceActive(actor: FollowUpActor, sequenceId: string, active: boolean) {
    const sequence = await this.repository.setSequenceActive(
      actor,
      sequenceId,
      active,
      this.clock(),
    );
    if (!sequence) throw new HttpError(404, "Follow-up sequence not found.");
    return sequence;
  }

  async deleteSequence(actor: FollowUpActor, sequenceId: string): Promise<void> {
    if (!(await this.repository.deleteSequence(actor, sequenceId, this.clock()))) {
      throw new HttpError(404, "Follow-up sequence not found.");
    }
  }

  listScheduled(
    tenantId: string,
    query: { page: number; limit: number; status?: FollowUpStatus; conversationId?: string },
  ) {
    return this.repository.listFollowUps(tenantId, query);
  }

  listConversation(tenantId: string, conversationId: string, page: number, limit: number) {
    return this.repository.listConversationFollowUps(tenantId, conversationId, page, limit);
  }

  listHistory(tenantId: string, page: number, limit: number) {
    return this.repository.listHistory(tenantId, page, limit);
  }

  async cancel(actor: FollowUpActor, followUpId: string) {
    const followUp = await this.repository.cancel(actor, followUpId, this.clock());
    if (!followUp) throw new HttpError(404, "Follow-up not found.");
    return followUp;
  }

  async reschedule(actor: FollowUpActor, followUpId: string, scheduledFor: Date) {
    if (scheduledFor <= this.clock()) {
      throw new HttpError(400, "Follow-up time must be in the future.");
    }
    const followUp = await this.repository.reschedule(
      actor,
      followUpId,
      scheduledFor,
      this.clock(),
    );
    if (!followUp) throw new HttpError(404, "Reschedulable follow-up not found.");
    return followUp;
  }
}
