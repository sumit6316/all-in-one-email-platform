import { GoogleRefreshFailure, type GoogleOAuthService } from "../oauth/google-oauth.service.ts";
import {
  credentialAssociatedData,
  CredentialEncryptionService,
} from "./credential-encryption.service.ts";
import {
  newRefreshLeaseId,
  type EmailAccountRepository,
  type StoredEmailAccount,
  type StoredOAuthCredentials,
} from "../email-account.repository.ts";
import { HttpError } from "../../../errors/http-error.ts";
import { GoogleAuthorizationRevokedError } from "../gmail/gmail.client.ts";

const REFRESH_SKEW_MS = 60_000;
const REFRESH_LEASE_MS = 30_000;
const WAIT_ATTEMPTS = 30;
const WAIT_INTERVAL_MS = 100;

export class TokenRefreshService {
  private readonly repository: EmailAccountRepository;
  private readonly encryption: CredentialEncryptionService;
  private readonly oauth: GoogleOAuthService;
  private readonly now: () => Date;
  private readonly delay: (milliseconds: number) => Promise<void>;

  constructor(
    repository: EmailAccountRepository,
    encryption: CredentialEncryptionService,
    oauth: GoogleOAuthService,
    dependencies: {
      now?: () => Date;
      delay?: (milliseconds: number) => Promise<void>;
    } = {},
  ) {
    this.repository = repository;
    this.encryption = encryption;
    this.oauth = oauth;
    this.now = dependencies.now ?? (() => new Date());
    this.delay =
      dependencies.delay ??
      ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  }

  async getAccessToken(
    tenantId: string,
    accountId: string,
    rejectedAccessToken?: string,
  ): Promise<string> {
    return (
      await this.getAccessTokenWithScopes(
        tenantId,
        accountId,
        rejectedAccessToken,
      )
    ).accessToken;
  }

  async getAccessTokenWithScopes(
    tenantId: string,
    accountId: string,
    rejectedAccessToken?: string,
  ): Promise<{ accessToken: string; scope: string }> {
    for (let attempt = 0; attempt < WAIT_ATTEMPTS; attempt += 1) {
      const account = await this.requireConnectedAccount(tenantId, accountId);
      const credentials = this.readCredentials(account);
      if (
        this.isUsable(account, this.now()) &&
        (!rejectedAccessToken || credentials.accessToken !== rejectedAccessToken)
      ) {
        return {
          accessToken: credentials.accessToken,
          scope: credentials.scope,
        };
      }

      const leaseId = newRefreshLeaseId();
      const now = this.now();
      const acquired = await this.repository.acquireRefreshLease(
        tenantId,
        accountId,
        leaseId,
        now,
        new Date(now.getTime() + REFRESH_LEASE_MS),
      );
      if (!acquired) {
        await this.delay(WAIT_INTERVAL_MS);
        continue;
      }

      try {
        const latest = await this.requireConnectedAccount(tenantId, accountId);
        const latestCredentials = this.readCredentials(latest);
        if (
          this.isUsable(latest, this.now()) &&
          (!rejectedAccessToken ||
            latestCredentials.accessToken !== rejectedAccessToken)
        ) {
          return {
            accessToken: latestCredentials.accessToken,
            scope: latestCredentials.scope,
          };
        }

        const refreshToken = latestCredentials.refreshToken;
        if (!refreshToken) {
          throw new GoogleAuthorizationRevokedError();
        }

        const refreshed = await this.oauth.refreshAccessToken(refreshToken);
        const nextCredentials: StoredOAuthCredentials = {
          accessToken: refreshed.accessToken,
          refreshToken: refreshed.refreshToken ?? refreshToken,
          scope: refreshed.scope || latestCredentials.scope,
        };
        const encrypted = this.encryption.encryptJson(
          nextCredentials,
          credentialAssociatedData(
            tenantId,
            latest.externalAccountId ?? accountId,
          ),
        );
        const saved = await this.repository.updateRefreshedCredentials(
          tenantId,
          accountId,
          leaseId,
          encrypted.ciphertext,
          encrypted.keyVersion,
          refreshed.expiresAt,
        );
        if (!saved) {
          throw new HttpError(409, "The email account changed during token refresh.");
        }
        return {
          accessToken: refreshed.accessToken,
          scope: nextCredentials.scope,
        };
      } catch (error) {
        if (error instanceof GoogleRefreshFailure && error.invalidGrant) {
          await this.repository.markReauthorizationRequired(
            tenantId,
            accountId,
            leaseId,
          );
          throw new GoogleAuthorizationRevokedError();
        }
        throw error;
      } finally {
        await this.repository.releaseRefreshLease(tenantId, accountId, leaseId);
      }
    }

    throw new HttpError(503, "Google token refresh is already in progress.");
  }

  private async requireConnectedAccount(
    tenantId: string,
    accountId: string,
  ): Promise<StoredEmailAccount> {
    const account = await this.repository.get(tenantId, accountId);
    if (!account) throw new HttpError(404, "Email account not found.");
    if (account.status === "error") {
      throw new HttpError(409, "Google authorization was revoked. Reconnect this account.");
    }
    if (account.status !== "connected") {
      throw new HttpError(409, "Email account is not connected.");
    }
    return account;
  }

  private readCredentials(account: StoredEmailAccount): StoredOAuthCredentials {
    if (
      !account.oauthCredentialsCiphertext ||
      !account.oauthCredentialKeyVersion
    ) {
      throw new HttpError(409, "Google authorization must be renewed.");
    }
    const credentials = this.encryption.decryptJson<StoredOAuthCredentials>(
      account.oauthCredentialsCiphertext,
      account.oauthCredentialKeyVersion,
      credentialAssociatedData(
        account.tenantId,
        account.externalAccountId ?? account.id,
      ),
    );
    if (
      typeof credentials.accessToken !== "string" ||
      credentials.accessToken.length === 0 ||
      typeof credentials.refreshToken !== "string" ||
      credentials.refreshToken.length === 0 ||
      typeof credentials.scope !== "string"
    ) {
      throw new HttpError(503, "Stored Google credentials are invalid.");
    }
    return credentials;
  }

  private isUsable(account: StoredEmailAccount, now: Date): boolean {
    return Boolean(
      account.oauthTokenExpiresAt &&
        account.oauthTokenExpiresAt.getTime() > now.getTime() + REFRESH_SKEW_MS,
    );
  }
}
