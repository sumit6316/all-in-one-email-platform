import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../../generated/prisma/client.ts";
import { cancelPendingFollowUps } from "../follow-ups/follow-up-cancellation.repository.ts";
import type {
  EmailAccountView,
  GoogleAccountType,
  OAuthCredentials,
} from "./email-account.types.ts";

export interface StoredEmailAccount extends EmailAccountView {
  tenantId: string;
  externalAccountId: string | null;
  oauthCredentialsCiphertext: string | null;
  oauthCredentialKeyVersion: string | null;
  oauthTokenExpiresAt: Date | null;
  oauthRefreshLeaseId: string | null;
  oauthRefreshLeaseUntil: Date | null;
  syncCursor: string | null;
}

export interface SaveGoogleAccountInput {
  tenantId: string;
  email: string;
  displayName: string | null;
  externalAccountId: string;
  accountType: GoogleAccountType;
  credentialsCiphertext: string;
  credentialKeyVersion: string;
  tokenExpiresAt: Date;
}

export interface EmailAccountRepository {
  list(tenantId: string): Promise<EmailAccountView[]>;
  get(tenantId: string, accountId: string): Promise<StoredEmailAccount | null>;
  findGoogleAccount(
    tenantId: string,
    externalAccountId: string,
    email: string,
  ): Promise<StoredEmailAccount | null>;
  saveGoogleAccount(input: SaveGoogleAccountInput): Promise<EmailAccountView>;
  acquireRefreshLease(
    tenantId: string,
    accountId: string,
    leaseId: string,
    now: Date,
    leaseUntil: Date,
  ): Promise<boolean>;
  updateRefreshedCredentials(
    tenantId: string,
    accountId: string,
    leaseId: string,
    ciphertext: string,
    keyVersion: string,
    expiresAt: Date,
  ): Promise<boolean>;
  releaseRefreshLease(tenantId: string, accountId: string, leaseId: string): Promise<void>;
  markReauthorizationRequired(
    tenantId: string,
    accountId: string,
    leaseId: string,
  ): Promise<void>;
  disconnect(tenantId: string, accountId: string): Promise<boolean>;
  saveSyncCursor(
    tenantId: string,
    accountId: string,
    cursor: string | null,
    syncedAt: Date,
  ): Promise<boolean>;
  saveSyncTimestamp(tenantId: string, accountId: string, syncedAt: Date): Promise<boolean>;
  markAccountReauthorizationRequired(tenantId: string, accountId: string): Promise<void>;
}

type AccountRow = {
  id: string;
  tenantId: string;
  emailNormalized: string;
  displayName: string | null;
  externalAccountId: string | null;
  googleAccountType: GoogleAccountType;
  status: EmailAccountView["status"];
  oauthCredentialsCiphertext: string | null;
  oauthCredentialKeyVersion: string | null;
  oauthTokenExpiresAt: Date | null;
  oauthRefreshLeaseId: string | null;
  oauthRefreshLeaseUntil: Date | null;
  syncCursor: string | null;
  lastSyncedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

function toStoredAccount(account: AccountRow): StoredEmailAccount {
  return {
    id: account.id,
    tenantId: account.tenantId,
    email: account.emailNormalized,
    displayName: account.displayName,
    provider: "gmail",
    googleAccountType: account.googleAccountType,
    status: account.status,
    externalAccountId: account.externalAccountId,
    oauthCredentialsCiphertext: account.oauthCredentialsCiphertext,
    oauthCredentialKeyVersion: account.oauthCredentialKeyVersion,
    oauthTokenExpiresAt: account.oauthTokenExpiresAt,
    oauthRefreshLeaseId: account.oauthRefreshLeaseId,
    oauthRefreshLeaseUntil: account.oauthRefreshLeaseUntil,
    syncCursor: account.syncCursor,
    lastSyncedAt: account.lastSyncedAt,
    createdAt: account.createdAt,
    updatedAt: account.updatedAt,
  };
}

function toView(account: AccountRow): EmailAccountView {
  return {
    id: account.id,
    email: account.emailNormalized,
    displayName: account.displayName,
    provider: "gmail",
    googleAccountType: account.googleAccountType,
    status: account.status,
    lastSyncedAt: account.lastSyncedAt,
    createdAt: account.createdAt,
    updatedAt: account.updatedAt,
  };
}

function credentialData(input: SaveGoogleAccountInput) {
  return {
    displayName: input.displayName,
    externalAccountId: input.externalAccountId,
    googleAccountType: input.accountType,
    oauthCredentialsCiphertext: input.credentialsCiphertext,
    oauthCredentialKeyVersion: input.credentialKeyVersion,
    oauthTokenExpiresAt: input.tokenExpiresAt,
    oauthRefreshLeaseId: null,
    oauthRefreshLeaseUntil: null,
    status: "connected" as const,
  };
}

export class PrismaEmailAccountRepository implements EmailAccountRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async list(tenantId: string): Promise<EmailAccountView[]> {
    const accounts = await this.prisma.emailAccount.findMany({
      where: { tenantId, provider: "gmail" },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    });
    return accounts.map((account) => toView(account));
  }

  async get(tenantId: string, accountId: string): Promise<StoredEmailAccount | null> {
    const account = await this.prisma.emailAccount.findFirst({
      where: { id: accountId, tenantId, provider: "gmail" },
    });
    return account ? toStoredAccount(account) : null;
  }

  async findGoogleAccount(
    tenantId: string,
    externalAccountId: string,
    email: string,
  ): Promise<StoredEmailAccount | null> {
    const bySubject = await this.prisma.emailAccount.findFirst({
      where: {
        tenantId,
        provider: "gmail",
        externalAccountId,
      },
    });
    if (bySubject) return toStoredAccount(bySubject);

    const byEmail = await this.prisma.emailAccount.findUnique({
      where: {
        tenantId_provider_emailNormalized: {
          tenantId,
          provider: "gmail",
          emailNormalized: email,
        },
      },
    });
    return byEmail ? toStoredAccount(byEmail) : null;
  }

  async saveGoogleAccount(input: SaveGoogleAccountInput): Promise<EmailAccountView> {
    const existing = await this.prisma.emailAccount.findFirst({
      where: {
        tenantId: input.tenantId,
        provider: "gmail",
        externalAccountId: input.externalAccountId,
      },
    });
    if (existing) {
      const updated = await this.prisma.emailAccount.update({
        where: { id: existing.id },
        data: {
          emailNormalized: input.email,
          ...credentialData(input),
        },
      });
      return toView(updated);
    }

    const account = await this.prisma.emailAccount.upsert({
      where: {
        tenantId_provider_emailNormalized: {
          tenantId: input.tenantId,
          provider: "gmail",
          emailNormalized: input.email,
        },
      },
      create: {
        tenantId: input.tenantId,
        provider: "gmail",
        emailNormalized: input.email,
        ...credentialData(input),
      },
      update: {
        ...credentialData(input),
      },
    });
    return toView(account);
  }

  async acquireRefreshLease(
    tenantId: string,
    accountId: string,
    leaseId: string,
    now: Date,
    leaseUntil: Date,
  ): Promise<boolean> {
    const result = await this.prisma.emailAccount.updateMany({
      where: {
        id: accountId,
        tenantId,
        provider: "gmail",
        status: "connected",
        OR: [
          { oauthRefreshLeaseUntil: null },
          { oauthRefreshLeaseUntil: { lt: now } },
        ],
      },
      data: {
        oauthRefreshLeaseId: leaseId,
        oauthRefreshLeaseUntil: leaseUntil,
      },
    });
    return result.count === 1;
  }

  async updateRefreshedCredentials(
    tenantId: string,
    accountId: string,
    leaseId: string,
    ciphertext: string,
    keyVersion: string,
    expiresAt: Date,
  ): Promise<boolean> {
    const result = await this.prisma.emailAccount.updateMany({
      where: {
        id: accountId,
        tenantId,
        status: "connected",
        oauthRefreshLeaseId: leaseId,
      },
      data: {
        oauthCredentialsCiphertext: ciphertext,
        oauthCredentialKeyVersion: keyVersion,
        oauthTokenExpiresAt: expiresAt,
      },
    });
    return result.count === 1;
  }

  async releaseRefreshLease(
    tenantId: string,
    accountId: string,
    leaseId: string,
  ): Promise<void> {
    await this.prisma.emailAccount.updateMany({
      where: { id: accountId, tenantId, oauthRefreshLeaseId: leaseId },
      data: { oauthRefreshLeaseId: null, oauthRefreshLeaseUntil: null },
    });
  }

  async markReauthorizationRequired(
    tenantId: string,
    accountId: string,
    leaseId: string,
  ): Promise<void> {
    await this.prisma.emailAccount.updateMany({
      where: {
        id: accountId,
        tenantId,
        oauthRefreshLeaseId: leaseId,
      },
      data: {
        status: "error",
        oauthCredentialsCiphertext: null,
        oauthCredentialKeyVersion: null,
        oauthTokenExpiresAt: null,
        oauthRefreshLeaseId: null,
        oauthRefreshLeaseUntil: null,
      },
    });
  }

  async disconnect(tenantId: string, accountId: string): Promise<boolean> {
    return this.prisma.$transaction(async (transaction) => {
      const result = await transaction.emailAccount.updateMany({
        where: { id: accountId, tenantId, provider: "gmail" },
        data: {
          status: "disconnected",
          oauthCredentialsCiphertext: null,
          oauthCredentialKeyVersion: null,
          oauthTokenExpiresAt: null,
          oauthRefreshLeaseId: null,
          oauthRefreshLeaseUntil: null,
        },
      });
      if (result.count === 1) {
        await cancelPendingFollowUps(
          transaction,
          tenantId,
          new Date(),
          "email_account_disconnected",
          { emailAccountId: accountId },
        );
      }
      return result.count === 1;
    });
  }

  async saveSyncCursor(
    tenantId: string,
    accountId: string,
    cursor: string | null,
    syncedAt: Date,
  ): Promise<boolean> {
    const result = await this.prisma.emailAccount.updateMany({
      where: { id: accountId, tenantId, provider: "gmail", status: "connected" },
      data: { syncCursor: cursor, lastSyncedAt: syncedAt },
    });
    return result.count === 1;
  }

  async saveSyncTimestamp(tenantId: string, accountId: string, syncedAt: Date): Promise<boolean> {
    const result = await this.prisma.emailAccount.updateMany({
      where: { id: accountId, tenantId, provider: "gmail", status: "connected" },
      data: { lastSyncedAt: syncedAt },
    });
    return result.count === 1;
  }

  async markAccountReauthorizationRequired(
    tenantId: string,
    accountId: string,
  ): Promise<void> {
    await this.prisma.emailAccount.updateMany({
      where: {
        id: accountId,
        tenantId,
        provider: "gmail",
        status: "connected",
      },
      data: {
        status: "error",
        oauthCredentialsCiphertext: null,
        oauthCredentialKeyVersion: null,
        oauthTokenExpiresAt: null,
        oauthRefreshLeaseId: null,
        oauthRefreshLeaseUntil: null,
      },
    });
  }
}

export function newRefreshLeaseId(): string {
  return randomUUID();
}

export type StoredOAuthCredentials = OAuthCredentials;
