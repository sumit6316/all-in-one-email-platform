import { HttpError } from "../../errors/http-error.ts";
import { logger } from "../../logger.ts";
import { getConfiguredPermissions } from "../../auth/permissions.ts";
import type { Authenticator } from "../../auth/auth.middleware.ts";
import {
  credentialAssociatedData,
  CredentialEncryptionService,
} from "./security/credential-encryption.service.ts";
import type { EmailAccountRepository, StoredOAuthCredentials } from "./email-account.repository.ts";
import type { GmailMessageService } from "./gmail/gmail.message.service.ts";
import { GoogleAuthorizationRevokedError } from "./gmail/gmail.client.ts";
import type { GmailProfileService } from "./gmail/gmail.profile.service.ts";
import type { GmailTokenService } from "./gmail/gmail.token.service.ts";
import type { GoogleOAuthService } from "./oauth/google-oauth.service.ts";
import type { OAuthStartContext } from "./oauth/google-oauth.service.ts";
import type { InboundEmailProcessor } from "../inbound-emails/inbound-email.types.ts";
import type {
  EmailAccountView,
  GmailSyncSummary,
} from "./email-account.types.ts";
import { normalizeGmailMessage } from "./gmail/gmail.message.service.ts";
import type { NormalizedGmailMessage } from "./gmail/gmail.types.ts";
import type { GmailSyncOptions } from "./email-account.validation.ts";
import type { WorkflowActor, AiWorkflowOrchestrator } from "../ai-workflow/ai-workflow.types.ts";
import { hasWorkflowPermissions } from "../ai-workflow/ai-workflow.service.ts";

interface WorkflowSyncContext {
  actor: WorkflowActor;
  permissions: string[];
}

const SYNC_PAGE_SIZE = 100;
const MAX_RANGE_MESSAGES = 500;
const THREAD_FETCH_CONCURRENCY = 5;

function normalizedEmail(value: string): string {
  return value.trim().toLowerCase();
}

function isEmail(value: string): boolean {
  return value.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export class EmailAccountService {
  private readonly repository: EmailAccountRepository;
  private readonly oauth: GoogleOAuthService;
  private readonly encryption: CredentialEncryptionService;
  private readonly profileService: GmailProfileService;
  private readonly messageService: GmailMessageService;
  private readonly tokenService: GmailTokenService;
  private readonly inboundEmailProcessor: InboundEmailProcessor;
  private readonly aiWorkflow: AiWorkflowOrchestrator | undefined;

  constructor(
    repository: EmailAccountRepository,
    oauth: GoogleOAuthService,
    encryption: CredentialEncryptionService,
    profileService: GmailProfileService,
    messageService: GmailMessageService,
    tokenService: GmailTokenService,
    inboundEmailProcessor: InboundEmailProcessor,
    aiWorkflow?: AiWorkflowOrchestrator,
  ) {
    this.repository = repository;
    this.oauth = oauth;
    this.encryption = encryption;
    this.profileService = profileService;
    this.messageService = messageService;
    this.tokenService = tokenService;
    this.inboundEmailProcessor = inboundEmailProcessor;
    this.aiWorkflow = aiWorkflow;
  }

  list(tenantId: string): Promise<EmailAccountView[]> {
    return this.repository.list(tenantId);
  }

  authorizationUrl(context: OAuthStartContext): Promise<string> {
    return this.oauth.authorizationUrl(context);
  }

  async get(tenantId: string, accountId: string): Promise<EmailAccountView> {
    const account = await this.repository.get(tenantId, accountId);
    if (!account) throw new HttpError(404, "Email account not found.");
    return this.safeView(account);
  }

  async completeOAuth(
    parameters: { state: string; code?: string; providerError?: string },
    authService: Authenticator,
  ): Promise<EmailAccountView> {
    const completion = await this.oauth.complete(parameters, authService);
    const profile = await this.profileService.getProfile(completion.tokens.accessToken);
    await authService.authenticateSession(completion.userId, completion.sessionId);
    const activeMembership = await authService.activeMembership(
      completion.userId,
      completion.tenantId,
    );
    if (
      activeMembership.role.systemRole ||
      activeMembership.role.tenantId !== completion.tenantId ||
      !getConfiguredPermissions(activeMembership.role.permissions).includes(
        "email-accounts:connect",
      )
    ) {
      throw new HttpError(403, "Permission denied.");
    }
    const email = normalizedEmail(profile.emailAddress);
    if (!isEmail(email)) {
      throw new HttpError(502, "Google returned an invalid Gmail account address.");
    }

    const existing = await this.repository.findGoogleAccount(
      completion.tenantId,
      completion.identity.subject,
      email,
    );
    if (existing?.externalAccountId && existing.externalAccountId !== completion.identity.subject) {
      throw new HttpError(409, "This Gmail address is already connected to another Google identity.");
    }

    let existingCredentials: StoredOAuthCredentials | null = null;
    if (
      !completion.tokens.refreshToken &&
      existing?.oauthCredentialsCiphertext &&
      existing.oauthCredentialKeyVersion
    ) {
      existingCredentials = this.encryption.decryptJson<StoredOAuthCredentials>(
        existing.oauthCredentialsCiphertext,
        existing.oauthCredentialKeyVersion,
        credentialAssociatedData(
          completion.tenantId,
          completion.identity.subject,
        ),
      );
    }

    const refreshToken =
      completion.tokens.refreshToken ?? existingCredentials?.refreshToken;
    if (!refreshToken) {
      throw new HttpError(
        409,
        "Google did not issue a refresh token. Reconnect with Google consent to enable mailbox access.",
      );
    }
    const credentials: StoredOAuthCredentials = {
      accessToken: completion.tokens.accessToken,
      refreshToken,
      scope: completion.tokens.scope,
    };
    const encrypted = this.encryption.encryptJson(
      credentials,
      credentialAssociatedData(
        completion.tenantId,
        completion.identity.subject,
      ),
    );
    const account = await this.repository.saveGoogleAccount({
      tenantId: completion.tenantId,
      email,
      displayName: completion.identity.name,
      externalAccountId: completion.identity.subject,
      accountType: completion.identity.accountType,
      credentialsCiphertext: encrypted.ciphertext,
      credentialKeyVersion: encrypted.keyVersion,
      tokenExpiresAt: completion.tokens.expiresAt,
    });
    return account;
  }

  async disconnect(tenantId: string, accountId: string): Promise<void> {
    const existing = await this.repository.get(tenantId, accountId);
    if (!existing) throw new HttpError(404, "Email account not found.");

    let refreshToken: string | null = null;
    let couldDecrypt = true;
    if (
      existing.oauthCredentialsCiphertext &&
      existing.oauthCredentialKeyVersion
    ) {
      try {
        const credentials = this.encryption.decryptJson<StoredOAuthCredentials>(
          existing.oauthCredentialsCiphertext,
          existing.oauthCredentialKeyVersion,
          credentialAssociatedData(
            tenantId,
            existing.externalAccountId ?? accountId,
          ),
        );
        refreshToken = credentials.refreshToken;
      } catch {
        couldDecrypt = false;
      }
    }

    await this.repository.disconnect(tenantId, accountId);
    if (!couldDecrypt) {
      throw new HttpError(
        502,
        "The account was disconnected locally, but Google token revocation could not be confirmed.",
        true,
      );
    }
    if (refreshToken) {
      try {
        await this.oauth.revokeToken(refreshToken);
      } catch {
        throw new HttpError(
          502,
          "The account was disconnected locally, but Google token revocation could not be confirmed.",
          true,
        );
      }
    }
  }

  async sync(
    tenantId: string,
    accountId: string,
    workflowContext?: WorkflowSyncContext,
    options: GmailSyncOptions = { mode: "default" },
  ): Promise<GmailSyncSummary> {
    const account = await this.repository.get(tenantId, accountId);
    if (!account) throw new HttpError(404, "Email account not found.");
    if (account.status !== "connected") {
      throw new HttpError(409, "Email account is not connected.");
    }

    const accessToken = await this.tokenService.getAccessToken(tenantId, accountId);
    try {
      return await this.syncWithToken(
        tenantId,
        accountId,
        account,
        accessToken,
        workflowContext,
        options,
      );
    } catch (error) {
      if (!(error instanceof GoogleAuthorizationRevokedError)) throw error;
    }

    const refreshedAccessToken = await this.tokenService.getAccessToken(
      tenantId,
      accountId,
      accessToken,
    );
    try {
      return await this.syncWithToken(
        tenantId,
        accountId,
        account,
        refreshedAccessToken,
        workflowContext,
        options,
      );
    } catch (error) {
      if (!(error instanceof GoogleAuthorizationRevokedError)) throw error;
      await this.repository.markAccountReauthorizationRequired(tenantId, accountId);
      throw new HttpError(409, "Google authorization was revoked. Reconnect this account.");
    }
  }

  private async syncWithToken(
    tenantId: string,
    accountId: string,
    account: NonNullable<Awaited<ReturnType<EmailAccountRepository["get"]>>>,
    accessToken: string,
    workflowContext?: WorkflowSyncContext,
    options: GmailSyncOptions = { mode: "default" },
  ): Promise<GmailSyncSummary> {
    const profile = await this.profileService.getProfile(accessToken);
    const profileEmail = normalizedEmail(profile.emailAddress);
    if (profileEmail !== account.email) {
      throw new HttpError(409, "The connected Google identity no longer matches this Gmail account.");
    }

    if (options.mode !== "default") {
      return this.syncSelected(tenantId, accountId, account, accessToken, options, workflowContext);
    }

    const page = await this.messageService.listMessages(accessToken, {
      pageToken: account.syncCursor,
      maxResults: SYNC_PAGE_SIZE,
    });
    const threadIds = [...new Set(page.messages.map((message) => message.threadId))];
    let messagesProcessed = 0;
    let threadsProcessed = 0;
    let created = 0;
    let duplicates = 0;
    for (let offset = 0; offset < threadIds.length; offset += THREAD_FETCH_CONCURRENCY) {
      const batch = threadIds.slice(offset, offset + THREAD_FETCH_CONCURRENCY);
      const threads = await Promise.all(
        batch.map((threadId) => this.messageService.getThread(accessToken, threadId)),
      );
      for (const thread of threads) {
        const normalized = thread.messages.map((message) =>
          normalizeGmailMessage(message, account.email),
        );
        const result = await this.inboundEmailProcessor.processThread(
          { tenantId, emailAccountId: accountId },
          normalized.map((message) => ({
            providerMessageId: message.providerMessageId,
            providerThreadId: message.providerThreadId,
            from: message.fromEmailNormalized,
            to: [message.toEmailNormalized],
            cc: message.ccEmailNormalized,
            subject: message.subject,
            bodyText: message.bodyText,
            receivedAt: message.occurredAt,
            providerMetadata: message.providerMetadata,
          })),
        );
        if (
          this.aiWorkflow &&
          workflowContext &&
          hasWorkflowPermissions(workflowContext.permissions) &&
          result.newLatestInboundMessageId
        ) {
          this.aiWorkflow.schedule(
            workflowContext.actor,
            result.newLatestInboundMessageId,
          );
        }
        messagesProcessed += result.createdCount + result.duplicateCount;
        created += result.createdCount;
        duplicates += result.duplicateCount;
        threadsProcessed += 1;
      }
    }

    const saved = await this.repository.saveSyncCursor(
      tenantId,
      accountId,
      page.nextPageToken,
      new Date(),
    );
    if (!saved) throw new HttpError(409, "Email account changed during synchronization.");
    return {
      accountId,
      threadsProcessed,
      messagesProcessed,
      continuationAvailable: Boolean(page.nextPageToken),
      fetched: messagesProcessed,
      imported: created,
      skipped: duplicates,
      failed: 0,
    };
  }

  private async syncSelected(
    tenantId: string,
    accountId: string,
    account: NonNullable<Awaited<ReturnType<EmailAccountRepository["get"]>>>,
    accessToken: string,
    options: Exclude<GmailSyncOptions, { mode: "default" }>,
    workflowContext?: WorkflowSyncContext,
  ): Promise<GmailSyncSummary> {
    let query = "in:inbox";
    let target = MAX_RANGE_MESSAGES;
    if (options.mode === "dateRange") {
      const after = Date.parse(`${options.from}T00:00:00.000Z`) / 1000 - 1;
      const before = Date.parse(`${options.to}T00:00:00.000Z`) / 1000 + 86_400;
      query += ` after:${after} before:${before}`;
    } else {
      target = options.limit;
    }

    // Gmail lists messages newest first by internal date.
    const selected: { id: string; threadId: string }[] = [];
    const seenPageTokens = new Set<string>();
    let pageToken: string | undefined;
    let more = false;
    do {
      const page = await this.messageService.listMessages(accessToken, {
        query,
        maxResults: Math.min(SYNC_PAGE_SIZE, target - selected.length),
        ...(pageToken ? { pageToken } : {}),
      });
      for (const message of page.messages) {
        if (selected.length < target && !selected.some((item) => item.id === message.id)) {
          selected.push(message);
        }
      }
      pageToken = page.nextPageToken ?? undefined;
      if (pageToken && seenPageTokens.has(pageToken)) {
        throw new HttpError(502, "Google returned a repeated Gmail page token.");
      }
      if (pageToken) seenPageTokens.add(pageToken);
      more = Boolean(pageToken);
    } while (pageToken && selected.length < target);

    let imported = 0;
    let skipped = 0;
    let outsideRange = 0;
    let failed = 0;
    let threadsProcessed = 0;
    const messagesByThread = new Map<string, NormalizedGmailMessage[]>();
    for (let offset = 0; offset < selected.length; offset += THREAD_FETCH_CONCURRENCY) {
      const batch = selected.slice(offset, offset + THREAD_FETCH_CONCURRENCY);
      const settled = await Promise.allSettled(
        batch.map(async (reference) => {
          const message = await this.messageService.getMessage(accessToken, reference.id);
          if (message.id !== reference.id || message.threadId !== reference.threadId) {
            throw new HttpError(502, "Google returned an unexpected Gmail message.");
          }
          return normalizeGmailMessage(message, account.email);
        }),
      );
      for (const outcome of settled) {
        if (outcome.status === "rejected") {
          if (outcome.reason instanceof GoogleAuthorizationRevokedError) throw outcome.reason;
          logger.error(
            {
              accountId,
              errorName: outcome.reason instanceof Error ? outcome.reason.name : "UnknownError",
            },
            "Gmail message synchronization failed",
          );
          failed += 1;
          continue;
        }
        const message = outcome.value;
        if (options.mode === "dateRange") {
          const time = message.occurredAt.getTime();
          if (time < Date.parse(`${options.from}T00:00:00.000Z`) ||
              time >= Date.parse(`${options.to}T00:00:00.000Z`) + 86_400_000) {
            skipped += 1;
            outsideRange += 1;
            continue;
          }
        }
        const thread = messagesByThread.get(message.providerThreadId) ?? [];
        thread.push(message);
        messagesByThread.set(message.providerThreadId, thread);
      }
    }

    for (const normalized of messagesByThread.values()) {
      try {
        const result = await this.inboundEmailProcessor.processThread(
          { tenantId, emailAccountId: accountId },
          normalized.map((message) => ({
            providerMessageId: message.providerMessageId,
            providerThreadId: message.providerThreadId,
            from: message.fromEmailNormalized,
            to: [message.toEmailNormalized],
            cc: message.ccEmailNormalized,
            subject: message.subject,
            bodyText: message.bodyText,
            receivedAt: message.occurredAt,
            providerMetadata: message.providerMetadata,
          })),
        );
        imported += result.createdCount;
        skipped += result.duplicateCount;
        threadsProcessed += 1;
        if (
          this.aiWorkflow &&
          workflowContext &&
          hasWorkflowPermissions(workflowContext.permissions) &&
          result.newLatestInboundMessageId
        ) {
          this.aiWorkflow.schedule(workflowContext.actor, result.newLatestInboundMessageId);
        }
      } catch (error) {
        logger.error(
          { accountId, errorName: error instanceof Error ? error.name : "UnknownError" },
          "Gmail thread processing failed",
        );
        failed += normalized.length;
      }
    }

    // Only a fully successful run advances lastSyncedAt; the default cursor is left untouched.
    if (failed === 0) {
      const saved = await this.repository.saveSyncTimestamp(
        tenantId,
        accountId,
        new Date(),
      );
      if (!saved) throw new HttpError(409, "Email account changed during synchronization.");
    }
    return {
      accountId,
      threadsProcessed,
      messagesProcessed: imported + skipped - outsideRange,
      continuationAvailable: options.mode === "dateRange" && more,
      fetched: selected.length,
      imported,
      skipped,
      failed,
    };
  }

  private safeView(account: NonNullable<Awaited<ReturnType<EmailAccountRepository["get"]>>>): EmailAccountView {
    return {
      id: account.id,
      email: account.email,
      displayName: account.displayName,
      provider: "gmail",
      googleAccountType: account.googleAccountType,
      status: account.status,
      lastSyncedAt: account.lastSyncedAt,
      createdAt: account.createdAt,
      updatedAt: account.updatedAt,
    };
  }
}
