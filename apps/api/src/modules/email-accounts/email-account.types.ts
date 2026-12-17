export type GoogleAccountType = "consumer" | "workspace" | "unknown";

export interface EmailAccountView {
  id: string;
  email: string;
  displayName: string | null;
  provider: "gmail";
  googleAccountType: GoogleAccountType;
  status: "connected" | "disconnected" | "error" | "disabled";
  lastSyncedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OAuthCredentials {
  accessToken: string;
  refreshToken: string;
  scope: string;
}

export interface GoogleTokenResponse {
  accessToken: string;
  refreshToken?: string;
  expiresAt: Date;
  scope: string;
  idToken?: string;
}

export interface GoogleIdentity {
  subject: string;
  email: string;
  name: string | null;
  accountType: GoogleAccountType;
}

export interface GmailSyncSummary {
  accountId: string;
  threadsProcessed: number;
  messagesProcessed: number;
  continuationAvailable: boolean;
  fetched: number;
  imported: number;
  skipped: number;
  failed: number;
}
