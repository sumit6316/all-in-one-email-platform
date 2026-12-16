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

export interface GmailSyncSummary {
  accountId: string
  threadsProcessed: number
  messagesProcessed: number
  continuationAvailable: boolean
}
