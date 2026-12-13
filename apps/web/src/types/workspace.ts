export interface CurrentUser {
  name: string
  email: string
  initials: string
  role: string
  workspace: string
  plan: string
}

export type NotificationKind =
  | "reply"
  | "approval"
  | "meeting"
  | "limit"
  | "deliverability"

export interface WorkspaceNotification {
  id: string
  kind: NotificationKind
  title: string
  description: string
  occurredAt: string
  read: boolean
}

export type SearchItemCategory = "page" | "lead" | "conversation"

export interface SearchItem {
  id: string
  label: string
  description: string
  category: SearchItemCategory
  sectionId?: string
}
