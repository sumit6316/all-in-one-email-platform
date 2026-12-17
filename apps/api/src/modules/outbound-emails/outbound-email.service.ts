import { HttpError } from "../../errors/http-error.ts";
import { logger } from "../../logger.ts";
import {
  GoogleApiError,
  GoogleAuthorizationRevokedError,
  GoogleRateLimitError,
  GoogleSendScopeRequiredError,
  type GmailClient,
} from "../email-accounts/gmail/gmail.client.ts";
import type { GmailTokenService } from "../email-accounts/gmail/gmail.token.service.ts";
import { GOOGLE_GMAIL_READONLY_SCOPE, GOOGLE_GMAIL_SEND_SCOPE } from "../email-accounts/oauth/google-oauth.service.ts";
import {
  buildReplyMime,
  getHeader,
  outboundRfcMessageId,
} from "./outbound-email.mime.ts";
import type {
  OutboundActor,
  OutboundClaimResult,
  OutboundEmailCandidate,
  OutboundListQuery,
  OutboundMessageSummary,
  OutboundRepository,
} from "./outbound-email.types.ts";

const RECONCILE_STALE_AFTER_MS = 2 * 60 * 1000;
const DEFAULT_RETRY_DELAY_MS = 60 * 1000;
const MAX_RETRY_DELAY_MS = 60 * 60 * 1000;

interface GmailAccess {
  accessToken: string;
  scope: string;
}

interface ReplyThreading {
  sourceThreadId: string;
  rfcMessageId: string;
  inReplyTo: string;
  references?: string;
}

function hasScope(scopeString: string, requiredScope: string): boolean {
  return scopeString.split(/\s+/).includes(requiredScope);
}

function retryAt(value: string | null, now: Date): Date {
  let delay = DEFAULT_RETRY_DELAY_MS;
  if (value) {
    const seconds = Number(value);
    if (Number.isFinite(seconds) && seconds >= 0) {
      delay = seconds * 1000;
    } else {
      const date = Date.parse(value);
      if (Number.isFinite(date)) delay = Math.max(0, date - now.getTime());
    }
  }
  return new Date(now.getTime() + Math.min(delay, MAX_RETRY_DELAY_MS));
}

function requireClaim(result: OutboundClaimResult): OutboundEmailCandidate {
  if (result.kind === "claimed") return result.message;
  if (result.kind === "alreadySubmitted") {
    throw new HttpError(409, "This reply has already been submitted to Gmail.");
  }
  if (result.kind === "notFound") throw new HttpError(404, "Outbound message not found.");
  throw new HttpError(409, result.reason);
}

function failureKind(error: unknown, now: Date): {
  kind: "retry_pending" | "submission_unknown" | "failed" | "scope_required";
  safeCode: string;
  retryAt?: Date;
  providerResponseCode?: string;
} {
  if (error instanceof GoogleSendScopeRequiredError) {
    return {
      kind: "scope_required",
      safeCode: "gmail_send_scope_required",
      providerResponseCode: error.providerResponseCode,
    };
  }
  if (error instanceof GoogleRateLimitError) {
    return {
      kind: "retry_pending",
      safeCode: "gmail_rate_limited",
      retryAt: retryAt(error.retryAfter, now),
      providerResponseCode: error.providerResponseCode,
    };
  }
  if (error instanceof GoogleAuthorizationRevokedError) {
    return {
      kind: "retry_pending",
      safeCode: "gmail_reauthorization_required",
      retryAt: now,
      providerResponseCode: error.providerResponseCode,
    };
  }
  if (error instanceof GoogleApiError) {
    if (error.statusCode >= 500) {
      return {
        kind: "submission_unknown",
        safeCode: "gmail_provider_error",
        providerResponseCode: String(error.statusCode),
      };
    }
    return {
      kind: "failed",
      safeCode: "gmail_rejected_request",
      providerResponseCode: String(error.statusCode),
    };
  }
  if (error instanceof HttpError) {
    if (error.statusCode >= 500) {
      return { kind: "submission_unknown", safeCode: "gmail_request_outcome_unknown" };
    }
    return { kind: "failed", safeCode: "gmail_request_rejected" };
  }
  return { kind: "submission_unknown", safeCode: "gmail_transport_outcome_unknown" };
}

export class OutboundEmailService {
  private readonly repository: OutboundRepository;
  private readonly gmail: GmailClient;
  private readonly tokenService: Pick<GmailTokenService, "getAccessTokenWithScopes">;
  private readonly clock: () => Date;

  constructor(
    repository: OutboundRepository,
    gmail: GmailClient,
    tokenService: Pick<GmailTokenService, "getAccessTokenWithScopes">,
    clock: () => Date = () => new Date(),
  ) {
    this.repository = repository;
    this.gmail = gmail;
    this.tokenService = tokenService;
    this.clock = clock;
  }

  list(
    tenantId: string,
    query: OutboundListQuery,
  ) {
    return this.repository.list(tenantId, query);
  }

  async get(tenantId: string, messageId: string) {
    const message = await this.repository.getSummary(tenantId, messageId);
    if (!message) throw new HttpError(404, "Outbound message not found.");
    return message;
  }

  async send(
    actor: OutboundActor,
    messageId: string,
    mode: "send" | "retry" = "send",
  ): Promise<{ message: OutboundMessageSummary; alreadySubmitted: boolean }> {
    const current = await this.repository.getForSend(actor.tenantId, messageId);
    if (!current) throw new HttpError(404, "Outbound message not found.");
    if (current.status === "provider_submitted" || current.status === "delivered") {
      return { message: await this.get(actor.tenantId, messageId), alreadySubmitted: true };
    }
    if (current.status === "submission_unknown" || current.status === "sending") {
      throw new HttpError(409, "Reconcile this Gmail submission before retrying.");
    }
    if (
      (mode === "send" && current.status !== "approved") ||
      (mode === "retry" && current.status !== "retry_pending")
    ) {
      throw new HttpError(409, "This outbound message is not eligible for sending.");
    }

    const { access, threading } = await this.prepareReply(current);
    const raw = buildReplyMime({
      from: current.emailAccount.emailNormalized,
      to: current.recipientEmailNormalized,
      subject: current.draftVersion.subject,
      bodyText: current.draftVersion.bodyText,
      rfcMessageId: threading.rfcMessageId,
      replyHeaders: {
        messageId: threading.inReplyTo,
        ...(threading.references ? { references: threading.references } : {}),
      },
    });
    const claimResult = await this.repository.claim(
      actor,
      messageId,
      this.clock(),
      mode,
    );
    if (claimResult.kind === "alreadySubmitted") {
      return {
        message: await this.get(actor.tenantId, messageId),
        alreadySubmitted: true,
      };
    }
    const claimed = requireClaim(claimResult);
    let providerMessage: { messageId: string; threadId: string };
    try {
      providerMessage = await this.sendWithRefresh(
        actor,
        claimed,
        access,
        raw,
        threading.sourceThreadId,
      );
    } catch (error) {
      const failure = failureKind(error, this.clock());
      await this.repository.markFailure(
        actor,
        claimed.id,
        failure,
        this.clock(),
      );
      if (failure.kind === "scope_required") throw new GoogleSendScopeRequiredError();
      if (failure.kind === "retry_pending") {
        if (failure.safeCode === "gmail_reauthorization_required") {
          throw new HttpError(
            409,
            "Reconnect this Google account, then retry the approved reply.",
            true,
          );
        }
        throw new HttpError(429, "Gmail rate-limited the send; retry after the provider delay.", true);
      }
      if (failure.kind === "submission_unknown") {
        throw new HttpError(
          503,
          "Gmail submission outcome is uncertain; reconcile status before retrying.",
          true,
        );
      }
      throw new HttpError(502, "Gmail did not accept the outbound reply.", true);
    }
    try {
      await this.repository.markSubmitted(actor, claimed.id, providerMessage, this.clock());
    } catch (error) {
      logger.error(
        { messageId: claimed.id, errorName: error instanceof Error ? error.name : "UnknownError" },
        "Could not persist Gmail submission",
      );
      await this.repository.markFailure(
        actor,
        claimed.id,
        { kind: "submission_unknown", safeCode: "gmail_submission_persistence_unknown" },
        this.clock(),
      );
      throw new HttpError(
        503,
        "Gmail accepted the reply, but its saved status is uncertain; reconcile before retrying.",
        true,
      );
    }
    return { message: await this.get(actor.tenantId, claimed.id), alreadySubmitted: false };
  }

  async reconcile(
    actor: OutboundActor,
    messageId: string,
  ): Promise<{ message: OutboundMessageSummary; reconciled: boolean }> {
    const initial = await this.repository.getForSend(actor.tenantId, messageId);
    if (!initial) throw new HttpError(404, "Outbound message not found.");
    if (initial.status === "provider_submitted" || initial.status === "delivered") {
      return { message: await this.get(actor.tenantId, messageId), reconciled: true };
    }
    const result = await this.repository.beginReconciliation(
      actor,
      messageId,
      this.clock(),
      new Date(this.clock().getTime() - RECONCILE_STALE_AFTER_MS),
    );
    const candidate = requireClaim(result);
    if (!candidate.sourceMessage?.providerThreadId) {
      throw new HttpError(409, "The original Gmail thread is unavailable for reconciliation.");
    }

    const access = await this.getAccess(actor.tenantId, candidate.emailAccountId);
    if (!hasScope(access.scope, GOOGLE_GMAIL_READONLY_SCOPE)) {
      throw new HttpError(409, "Reconnect this Google account to restore Gmail read access.");
    }
    const rfcMessageId = outboundRfcMessageId(
      candidate.id,
      candidate.emailAccount.emailNormalized,
    );
    const queryId = rfcMessageId.slice(1, -1);
    const found = await this.gmail.listMessages(access.accessToken, {
      query: `in:sent rfc822msgid:${queryId}`,
      maxResults: 5,
    });
    for (const reference of found.messages) {
      const providerMessage = await this.gmail.getMessageMetadata(
        access.accessToken,
        reference.id,
      );
      const messageIdHeader = getHeader(providerMessage.payload?.headers, "Message-ID");
      if (
        messageIdHeader?.trim() === rfcMessageId &&
        providerMessage.threadId === candidate.sourceMessage.providerThreadId
      ) {
        await this.repository.markSubmitted(
          actor,
          candidate.id,
          { messageId: providerMessage.id, threadId: providerMessage.threadId },
          this.clock(),
        );
        return { message: await this.get(actor.tenantId, candidate.id), reconciled: true };
      }
    }
    return { message: await this.get(actor.tenantId, candidate.id), reconciled: false };
  }

  private async prepareReply(
    message: OutboundEmailCandidate,
  ): Promise<{ access: GmailAccess; threading: ReplyThreading }> {
    const source = message.sourceMessage;
    if (!source?.providerMessageId || !source.providerThreadId) {
      throw new HttpError(409, "The original Gmail message is unavailable.");
    }
    const run = async (access: GmailAccess) => {
      if (!hasScope(access.scope, GOOGLE_GMAIL_SEND_SCOPE)) {
        throw new GoogleSendScopeRequiredError();
      }
      const profile = await this.gmail.getProfile(access.accessToken);
      if (profile.emailAddress.trim().toLowerCase() !== message.emailAccount.emailNormalized) {
        throw new HttpError(409, "The connected Google identity does not match this email account.");
      }
      const original = await this.gmail.getMessageMetadata(
        access.accessToken,
        source.providerMessageId!,
      );
      if (original.threadId !== source.providerThreadId) {
        throw new HttpError(409, "The original Gmail message no longer matches this conversation.");
      }
      const inReplyTo = getHeader(original.payload?.headers, "Message-ID");
      if (!inReplyTo) {
        throw new HttpError(409, "The original Gmail message is missing reply-thread metadata.");
      }
      return {
        access,
        threading: {
          sourceThreadId: source.providerThreadId!,
          rfcMessageId: outboundRfcMessageId(message.id, message.emailAccount.emailNormalized),
          inReplyTo,
          ...(getHeader(original.payload?.headers, "References")
            ? { references: getHeader(original.payload?.headers, "References") }
            : {}),
        },
      };
    };

    let access = await this.getAccess(message.tenantId, message.emailAccountId);
    try {
      return await run(access);
    } catch (error) {
      if (!(error instanceof GoogleAuthorizationRevokedError)) throw error;
      access = await this.getAccess(
        message.tenantId,
        message.emailAccountId,
        access.accessToken,
      );
      try {
        return await run(access);
      } catch (retryError) {
        if (retryError instanceof GoogleAuthorizationRevokedError) {
          throw new GoogleAuthorizationRevokedError();
        }
        throw retryError;
      }
    }
  }

  private async sendWithRefresh(
    actor: OutboundActor,
    message: OutboundEmailCandidate,
    currentAccess: GmailAccess,
    raw: string,
    threadId: string,
  ): Promise<{ messageId: string; threadId: string }> {
    try {
      const sent = await this.gmail.sendMessage(currentAccess.accessToken, raw, threadId);
      return { messageId: sent.id, threadId: sent.threadId };
    } catch (error) {
      if (!(error instanceof GoogleAuthorizationRevokedError)) throw error;
      const refreshed = await this.getAccess(
        actor.tenantId,
        message.emailAccountId,
        currentAccess.accessToken,
      );
      if (!hasScope(refreshed.scope, GOOGLE_GMAIL_SEND_SCOPE)) {
        throw new GoogleSendScopeRequiredError();
      }
      try {
        const sent = await this.gmail.sendMessage(refreshed.accessToken, raw, threadId);
        return { messageId: sent.id, threadId: sent.threadId };
      } catch (retryError) {
        if (retryError instanceof GoogleAuthorizationRevokedError) {
          throw new GoogleAuthorizationRevokedError();
        }
        throw retryError;
      }
    }
  }

  private getAccess(
    tenantId: string,
    accountId: string,
    rejectedAccessToken?: string,
  ): Promise<GmailAccess> {
    return this.tokenService.getAccessTokenWithScopes(
      tenantId,
      accountId,
      rejectedAccessToken,
    );
  }
}
