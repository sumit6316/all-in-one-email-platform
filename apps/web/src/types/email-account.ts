export interface EmailAccount {
  id: string
  email: string
  displayName: string | null
  provider: "gmail"
  googleAccountType: "consumer" | "workspace" | "unknown"
  status: "connected" | "disconnected" | "error" | "disabled"
  lastSyncedAt: string | null
  createdAt: string
  updatedAt: string
}

export type GmailSyncRequest =
  | { mode: "dateRange"; from: string; to: string }
  | { mode: "latest"; limit: number }

export interface GmailSyncSummary {
  accountId: string
  threadsProcessed: number
  messagesProcessed: number
  continuationAvailable: boolean
  fetched: number
  imported: number
  skipped: number
  failed: number
}
