import type { GmailClient } from "./gmail.client.ts";
import { HttpError } from "../../../errors/http-error.ts";
import type {
  GmailListResult,
  GmailMessage,
  GmailPageOptions,
  GmailThread,
  NormalizedGmailMessage,
} from "./gmail.types.ts";
import { extractEmailAddresses } from "../../inbound-emails/email-parser.service.ts";

function headerValue(message: GmailMessage, name: string): string {
  const headers = message.payload?.headers;
  const header = headers?.find(
    (candidate) =>
      typeof candidate?.name === "string" &&
      candidate.name.toLowerCase() === name.toLowerCase(),
  );
  return typeof header?.value === "string" ? header.value : "";
}

function decodeBase64Url(value: string): string {
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

function collectTextParts(part: GmailMessage["payload"], mimeType: string): string[] {
  if (!part) return [];
  const values: string[] = [];
  if (
    part.mimeType === mimeType &&
    typeof part.body?.data === "string" &&
    !part.filename
  ) {
    values.push(decodeBase64Url(part.body.data));
  }
  for (const child of part.parts ?? []) {
    values.push(...collectTextParts(child, mimeType));
  }
  return values;
}

export function normalizeGmailMessage(
  message: GmailMessage,
  accountEmail: string,
): NormalizedGmailMessage {
  const fromAddresses = extractEmailAddresses(headerValue(message, "from"));
  const toAddresses = extractEmailAddresses(headerValue(message, "to"));
  const ccAddresses = extractEmailAddresses(headerValue(message, "cc"));
  const from = fromAddresses[0];
  const to = toAddresses[0] ?? accountEmail.toLowerCase();
  if (!from || !to || !message.id || !message.threadId) {
    throw new HttpError(502, "Google returned incomplete Gmail message data.");
  }

  if (typeof message.internalDate !== "string" || !/^\d+$/.test(message.internalDate)) {
    throw new HttpError(502, "Google returned an invalid Gmail message timestamp.");
  }
  const occurredAt = new Date(Number(message.internalDate));
  if (!Number.isFinite(occurredAt.getTime())) {
    throw new HttpError(502, "Google returned an invalid Gmail message timestamp.");
  }

  const direction = from === accountEmail.toLowerCase() ? "outbound" : "inbound";
  const textParts = collectTextParts(message.payload, "text/plain");
  return {
    providerMessageId: message.id,
    providerThreadId: message.threadId,
    fromEmailNormalized: from,
    toEmailNormalized: to,
    subject: headerValue(message, "subject").slice(0, 998) || "(no subject)",
    bodyText: textParts.length ? textParts.join("\n").slice(0, 100_000) : null,
    participantEmails: [...new Set([...fromAddresses, ...toAddresses, ...ccAddresses])],
    ccEmailNormalized: ccAddresses,
    direction,
    status: direction === "inbound" ? "received" : "sent",
    occurredAt,
    providerMetadata: {
      ...(message.historyId ? { historyId: message.historyId } : {}),
      ...(message.labelIds ? { labelIds: message.labelIds } : {}),
    },
  };
}

export class GmailMessageService {
  private readonly client: GmailClient;

  constructor(client: GmailClient) {
    this.client = client;
  }

  listMessages(accessToken: string, options?: GmailPageOptions): Promise<GmailListResult> {
    return this.client.listMessages(accessToken, options);
  }

  getMessage(accessToken: string, messageId: string): Promise<GmailMessage> {
    return this.client.getMessage(accessToken, messageId);
  }

  getMessageMetadata(accessToken: string, messageId: string): Promise<GmailMessage> {
    return this.client.getMessageMetadata(accessToken, messageId);
  }

  getThread(accessToken: string, threadId: string): Promise<GmailThread> {
    return this.client.getThread(accessToken, threadId);
  }
}
