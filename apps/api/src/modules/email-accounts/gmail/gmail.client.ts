import { HttpError } from "../../../errors/http-error.ts";
import type {
  GmailListResult,
  GmailPart,
  GmailMessage,
  GmailPageOptions,
  GmailProfile,
  GmailThread,
} from "./gmail.types.ts";

const GMAIL_API_ROOT = "https://gmail.googleapis.com/gmail/v1/users/me";

export class GoogleApiError extends Error {
  readonly statusCode: number;
  readonly retryAfter: string | null;

  constructor(statusCode: number, retryAfter: string | null) {
    super("Google API request failed.");
    this.name = "GoogleApiError";
    this.statusCode = statusCode;
    this.retryAfter = retryAfter;
  }
}

export class GoogleRateLimitError extends HttpError {
  readonly retryAfter: string | null;
  readonly providerResponseCode = "429";

  constructor(retryAfter: string | null) {
    super(429, "Google temporarily rate-limited this request.");
    this.name = "GoogleRateLimitError";
    this.retryAfter = retryAfter;
  }
}

export class GoogleSendScopeRequiredError extends HttpError {
  readonly providerResponseCode = "403";

  constructor() {
    super(409, "Reconnect this Google account and grant Gmail send access.");
    this.name = "GoogleSendScopeRequiredError";
  }
}

export class GoogleAuthorizationRevokedError extends HttpError {
  readonly providerResponseCode = "401";

  constructor() {
    super(409, "Google authorization is no longer valid. Reconnect this account.");
    this.name = "GoogleAuthorizationRevokedError";
  }
}

export type FetchImplementation = typeof fetch;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parsePart(value: unknown): GmailPart {
  if (!isRecord(value)) {
    throw new HttpError(502, "Google returned invalid Gmail message data.");
  }
  const headers = value.headers;
  if (headers !== undefined && !Array.isArray(headers)) {
    throw new HttpError(502, "Google returned invalid Gmail message data.");
  }
  const parsedHeaders = Array.isArray(headers)
    ? headers.map((header) => {
        if (
          !isRecord(header) ||
          typeof header.name !== "string" ||
          typeof header.value !== "string"
        ) {
          throw new HttpError(502, "Google returned invalid Gmail message data.");
        }
        return { name: header.name, value: header.value };
      })
    : undefined;
  const body = value.body;
  if (
    body !== undefined &&
    (!isRecord(body) ||
      (body.data !== undefined && typeof body.data !== "string") ||
      (body.attachmentId !== undefined && typeof body.attachmentId !== "string") ||
      (body.size !== undefined && typeof body.size !== "number"))
  ) {
    throw new HttpError(502, "Google returned invalid Gmail message data.");
  }
  const parts = value.parts;
  if (parts !== undefined && !Array.isArray(parts)) {
    throw new HttpError(502, "Google returned invalid Gmail message data.");
  }
  if (
    (value.mimeType !== undefined && typeof value.mimeType !== "string") ||
    (value.filename !== undefined && typeof value.filename !== "string")
  ) {
    throw new HttpError(502, "Google returned invalid Gmail message data.");
  }

  return {
    ...(typeof value.mimeType === "string" ? { mimeType: value.mimeType } : {}),
    ...(typeof value.filename === "string" ? { filename: value.filename } : {}),
    ...(parsedHeaders ? { headers: parsedHeaders } : {}),
    ...(isRecord(body)
      ? {
          body: {
            ...(typeof body.size === "number" ? { size: body.size } : {}),
            ...(typeof body.data === "string" ? { data: body.data } : {}),
            ...(typeof body.attachmentId === "string"
              ? { attachmentId: body.attachmentId }
              : {}),
          },
        }
      : {}),
    ...(Array.isArray(parts) ? { parts: parts.map(parsePart) } : {}),
  };
}

function parseMessage(value: unknown): GmailMessage {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.threadId !== "string"
  ) {
    throw new HttpError(502, "Google returned invalid Gmail message data.");
  }
  if (
    (value.internalDate !== undefined && typeof value.internalDate !== "string") ||
    (value.historyId !== undefined && typeof value.historyId !== "string") ||
    (value.snippet !== undefined && typeof value.snippet !== "string") ||
    (value.labelIds !== undefined && !Array.isArray(value.labelIds))
  ) {
    throw new HttpError(502, "Google returned invalid Gmail message data.");
  }
  const labelIds = Array.isArray(value.labelIds)
    ? value.labelIds.map((label) => {
        if (typeof label !== "string") {
          throw new HttpError(502, "Google returned invalid Gmail message data.");
        }
        return label;
      })
    : undefined;
  return {
    id: value.id,
    threadId: value.threadId,
    ...(labelIds ? { labelIds } : {}),
    ...(typeof value.snippet === "string" ? { snippet: value.snippet } : {}),
    ...(typeof value.internalDate === "string"
      ? { internalDate: value.internalDate }
      : {}),
    ...(typeof value.historyId === "string" ? { historyId: value.historyId } : {}),
    ...(value.payload === undefined ? {} : { payload: parsePart(value.payload) }),
  };
}

export class GmailClient {
  private readonly fetchImplementation: FetchImplementation;

  constructor(fetchImplementation: FetchImplementation = fetch) {
    this.fetchImplementation = fetchImplementation;
  }

  async getProfile(accessToken: string): Promise<GmailProfile> {
    const body = await this.request<Record<string, unknown>>(
      accessToken,
      `${GMAIL_API_ROOT}/profile`,
    );
    if (
      typeof body.emailAddress !== "string" ||
      typeof body.messagesTotal !== "number" ||
      typeof body.threadsTotal !== "number"
    ) {
      throw new HttpError(502, "Google returned an invalid Gmail profile.");
    }

    return {
      emailAddress: body.emailAddress,
      messagesTotal: body.messagesTotal,
      threadsTotal: body.threadsTotal,
      historyId: typeof body.historyId === "string" ? body.historyId : null,
    };
  }

  async listMessages(
    accessToken: string,
    options: GmailPageOptions = {},
  ): Promise<GmailListResult> {
    const query = new URLSearchParams();
    const maxResults = options.maxResults ?? 100;
    query.set("maxResults", String(Math.max(1, Math.min(500, maxResults))));
    if (options.pageToken) query.set("pageToken", options.pageToken);
    if (options.query) query.set("q", options.query);

    const body = await this.request<Record<string, unknown>>(
      accessToken,
      `${GMAIL_API_ROOT}/messages?${query.toString()}`,
    );
    if (body.messages !== undefined && !Array.isArray(body.messages)) {
      throw new HttpError(502, "Google returned invalid Gmail message data.");
    }
    const references = Array.isArray(body.messages) ? body.messages : [];
    return {
      messages: references.map((message) => {
        const parsed = parseMessage(message);
        return { id: parsed.id, threadId: parsed.threadId };
      }),
      nextPageToken: typeof body.nextPageToken === "string" ? body.nextPageToken : null,
      resultSizeEstimate:
        typeof body.resultSizeEstimate === "number" ? body.resultSizeEstimate : 0,
    };
  }

  async getMessage(
    accessToken: string,
    messageId: string,
    format: "full" | "metadata" = "full",
    metadataHeaders?: string[],
  ): Promise<GmailMessage> {
    const query = new URLSearchParams({ format });
    for (const header of metadataHeaders ?? []) query.append("metadataHeaders", header);
    const message = await this.request<unknown>(
      accessToken,
      `${GMAIL_API_ROOT}/messages/${encodeURIComponent(messageId)}?${query.toString()}`,
    );
    return parseMessage(message);
  }

  getMessageMetadata(accessToken: string, messageId: string): Promise<GmailMessage> {
    return this.getMessage(accessToken, messageId, "metadata", [
      "From",
      "To",
      "Subject",
      "Date",
      "Message-ID",
      "References",
      "In-Reply-To",
    ]);
  }

  async sendMessage(
    accessToken: string,
    raw: string,
    threadId: string,
  ): Promise<{ id: string; threadId: string }> {
    const body = await this.request<unknown>(
      accessToken,
      `${GMAIL_API_ROOT}/messages/send`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ raw, threadId }),
      },
      true,
    );
    if (
      !isRecord(body) ||
      typeof body.id !== "string" ||
      typeof body.threadId !== "string"
    ) {
      throw new HttpError(502, "Google returned an invalid send response.");
    }
    return { id: body.id, threadId: body.threadId };
  }

  async getThread(accessToken: string, threadId: string): Promise<GmailThread> {
    const thread = await this.request<unknown>(
      accessToken,
      `${GMAIL_API_ROOT}/threads/${encodeURIComponent(threadId)}?format=full`,
    );
    if (
      !isRecord(thread) ||
      typeof thread.id !== "string" ||
      !Array.isArray(thread.messages)
    ) {
      throw new HttpError(502, "Google returned invalid Gmail thread data.");
    }
    return {
      id: thread.id,
      ...(typeof thread.historyId === "string" ? { historyId: thread.historyId } : {}),
      messages: thread.messages.map(parseMessage),
    };
  }

  private async request<T>(
    accessToken: string,
    url: string,
    init: RequestInit = {},
    sending = false,
  ): Promise<T> {
    let response: Response;
    try {
      const headers = new Headers(init.headers);
      headers.set("authorization", `Bearer ${accessToken}`);
      response = await this.fetchImplementation(url, {
        ...init,
        headers,
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new HttpError(503, "Google Gmail API is temporarily unavailable.", true);
    }

    if (!response.ok) {
      if (response.status === 401) {
        throw new GoogleAuthorizationRevokedError();
      }
      if (response.status === 429) {
        throw new GoogleRateLimitError(response.headers.get("retry-after"));
      }
      if (response.status === 403) {
        if (sending && await hasInsufficientSendScope(response)) {
          throw new GoogleSendScopeRequiredError();
        }
        throw new HttpError(403, "Google Workspace or account policy denied this request.");
      }
      throw new GoogleApiError(response.status, response.headers.get("retry-after"));
    }

    try {
      return (await response.json()) as T;
    } catch {
      throw new HttpError(502, "Google returned an invalid API response.");
    }
  }

}

async function hasInsufficientSendScope(response: Response): Promise<boolean> {
  if (/insufficient_scope/i.test(response.headers.get("www-authenticate") ?? "")) {
    return true;
  }
  try {
    const body: unknown = await response.clone().json();
    if (!isRecord(body) || !isRecord(body.error)) return false;
    const errors = body.error.errors;
    if (!Array.isArray(errors)) return false;
    return errors.some(
      (entry) =>
        isRecord(entry) &&
        (entry.reason === "insufficientPermissions" ||
          entry.reason === "insufficient_scope"),
    );
  } catch {
    return false;
  }
}
