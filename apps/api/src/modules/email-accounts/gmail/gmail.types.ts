export interface GmailProfile {
  emailAddress: string;
  messagesTotal: number;
  threadsTotal: number;
  historyId: string | null;
}

export interface GmailMessageReference {
  id: string;
  threadId: string;
}

export interface GmailListResult {
  messages: GmailMessageReference[];
  nextPageToken: string | null;
  resultSizeEstimate: number;
}

export interface GmailHeader {
  name: string;
  value: string;
}

export interface GmailBody {
  size?: number;
  data?: string;
  attachmentId?: string;
}

export interface GmailPart {
  mimeType?: string;
  filename?: string;
  headers?: GmailHeader[];
  body?: GmailBody;
  parts?: GmailPart[];
}

export interface GmailMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  historyId?: string;
  payload?: GmailPart;
}

export interface GmailThread {
  id: string;
  historyId?: string;
  messages: GmailMessage[];
}

export interface NormalizedGmailMessage {
  providerMessageId: string;
  providerThreadId: string;
  fromEmailNormalized: string;
  toEmailNormalized: string;
  ccEmailNormalized: string[];
  subject: string;
  bodyText: string | null;
  participantEmails: string[];
  direction: "inbound" | "outbound";
  status: "received" | "sent";
  occurredAt: Date;
  providerMetadata: Record<string, unknown>;
}

export interface GmailPageOptions {
  pageToken?: string | null;
  maxResults?: number;
  query?: string;
}
