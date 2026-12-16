import { HttpError } from "../../errors/http-error.ts";
import { inboundEmailMessageSchema } from "./inbound-email.validation.ts";
import type {
  NormalizedEmailInput,
  PersistableEmailMessage,
} from "./inbound-email.types.ts";

export function normalizeEmailMessage(input: unknown): NormalizedEmailInput {
  const parsed = inboundEmailMessageSchema.safeParse(input);
  if (!parsed.success) {
    throw new HttpError(400, "Invalid email message.");
  }

  const receivedAt =
    parsed.data.receivedAt instanceof Date
      ? parsed.data.receivedAt
      : new Date(parsed.data.receivedAt);
  if (!Number.isFinite(receivedAt.getTime())) {
    throw new HttpError(400, "Invalid email message timestamp.");
  }

  return {
    providerMessageId: parsed.data.providerMessageId,
    providerThreadId: parsed.data.providerThreadId,
    from: parsed.data.from.toLowerCase(),
    to: [...new Set(parsed.data.to.map((address) => address.toLowerCase()))],
    cc: [...new Set((parsed.data.cc ?? []).map((address) => address.toLowerCase()))],
    subject: parsed.data.subject.replace(/\s+/g, " ").trim() || "(no subject)",
    bodyText: parsed.data.bodyText,
    bodyHtmlRef: parsed.data.bodyHtmlRef,
    receivedAt,
    providerMetadata: parsed.data.providerMetadata ?? {},
  };
}

export function classifyEmailDirection(
  message: NormalizedEmailInput,
  accountEmail: string,
): PersistableEmailMessage {
  const direction = message.from === accountEmail.toLowerCase() ? "outbound" : "inbound";
  return {
    ...message,
    direction,
    status: direction === "inbound" ? "received" : "sent",
  };
}
