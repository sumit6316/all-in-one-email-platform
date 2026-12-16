import { HttpError } from "../../errors/http-error.ts";
import { normalizeEmailMessage } from "./email-normalizer.service.ts";
import type {
  InboundEmailProcessor,
  InboundEmailRepository,
  InboundThreadResult,
  TrustedEmailAccountContext,
} from "./inbound-email.types.ts";
import { trustedEmailAccountContextSchema } from "./inbound-email.validation.ts";

export class InboundEmailService implements InboundEmailProcessor {
  private readonly repository: InboundEmailRepository;

  constructor(repository: InboundEmailRepository) {
    this.repository = repository;
  }

  async processThread(
    context: TrustedEmailAccountContext,
    inputs: unknown[],
  ): Promise<InboundThreadResult> {
    if (!Array.isArray(inputs) || inputs.length > 500) {
      throw new HttpError(400, "Email thread contains an invalid number of messages.");
    }
    const parsedContext = trustedEmailAccountContextSchema.safeParse(context);
    if (!parsedContext.success) {
      throw new HttpError(400, "Invalid email account context.");
    }
    if (inputs.length === 0) {
      return { createdCount: 0, duplicateCount: 0, conversationId: null };
    }

    const messages = inputs.map(normalizeEmailMessage);
    const providerThreadId = messages[0]?.providerThreadId;
    if (!providerThreadId || messages.some((message) => message.providerThreadId !== providerThreadId)) {
      throw new HttpError(400, "All messages must belong to the same provider thread.");
    }
    const account = await this.repository.processThread(
      parsedContext.data,
      messages,
    );
    return account;
  }
}
