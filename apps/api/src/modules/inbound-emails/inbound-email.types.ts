export interface TrustedEmailAccountContext {
  tenantId: string;
  emailAccountId: string;
}

export interface NormalizedEmailInput {
  providerMessageId: string;
  providerThreadId: string;
  from: string;
  to: string[];
  cc: string[];
  subject: string;
  bodyText: string | null;
  bodyHtmlRef: string | null;
  receivedAt: Date;
  providerMetadata: Record<string, unknown>;
}

export interface PersistableEmailMessage extends NormalizedEmailInput {
  direction: "inbound" | "outbound";
  status: "received" | "sent";
}

export interface InboundThreadResult {
  createdCount: number;
  duplicateCount: number;
  conversationId: string | null;
  newLatestInboundMessageId?: string | null;
}

export interface InboundEmailProcessor {
  processThread(
    context: TrustedEmailAccountContext,
    messages: unknown[],
  ): Promise<InboundThreadResult>;
}

export interface InboundEmailRepository {
  processThread(
    context: TrustedEmailAccountContext,
    messages: NormalizedEmailInput[],
  ): Promise<InboundThreadResult>;
}
