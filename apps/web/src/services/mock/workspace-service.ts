import type {
  CurrentUser,
  SearchItem,
  WorkspaceNotification,
} from "@/types/workspace"

/**
 * Mock workspace data used by the app chrome (search, notifications, profile).
 * Kept separate from the dashboard snapshot mock; replace with
 * src/services/api/ once the corresponding contract is confirmed.
 */

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

export const currentUser: CurrentUser = {
  name: "Maya Chen",
  email: "maya@vestralabs.com",
  initials: "MC",
  role: "Growth lead",
  workspace: "Vestra Labs",
  plan: "Scale",
}

export function getWorkspaceNotifications(): WorkspaceNotification[] {
  return [
    {
      id: "notification-priya",
      kind: "reply",
      title: "New interested reply",
      description: "Priya Raman replied to Q4 outbound · Fathom",
      occurredAt: minutesAgo(12),
      read: false,
    },
    {
      id: "notification-sofia",
      kind: "approval",
      title: "Approval needed",
      description: "Scout's draft for Sofia Lindqvist is waiting",
      occurredAt: minutesAgo(104),
      read: false,
    },
    {
      id: "notification-daniel",
      kind: "meeting",
      title: "Meeting requested",
      description: "Daniel Okafor suggested Thursday at 14:00",
      occurredAt: minutesAgo(47),
      read: false,
    },
    {
      id: "notification-limit",
      kind: "limit",
      title: "Daily send limit",
      description: "86 of 120 sends used today",
      occurredAt: minutesAgo(120),
      read: true,
    },
    {
      id: "notification-domains",
      kind: "deliverability",
      title: "Deliverability is healthy",
      description: "All 3 sending domains passed checks",
      occurredAt: minutesAgo(190),
      read: true,
    },
  ]
}

const searchLeads: SearchItem[] = [
  {
    id: "search-lead-priya",
    label: "Priya Raman",
    description: "VP Operations · Fathom",
    category: "lead",
    sectionId: "leads",
  },
  {
    id: "search-lead-daniel",
    label: "Daniel Okafor",
    description: "VP Sales · Meridian",
    category: "lead",
    sectionId: "leads",
  },
  {
    id: "search-lead-sofia",
    label: "Sofia Lindqvist",
    description: "Founder · Nordkap",
    category: "lead",
    sectionId: "leads",
  },
  {
    id: "search-lead-marcus",
    label: "Marcus Webb",
    description: "RevOps Lead · Halcyon",
    category: "lead",
    sectionId: "leads",
  },
  {
    id: "search-lead-amara",
    label: "Amara Singh",
    description: "Head of Growth · Tandem",
    category: "lead",
    sectionId: "leads",
  },
  {
    id: "search-conversation-priya",
    label: "Priya Raman · Fathom",
    description: "Interested · Last reply 12m ago",
    category: "conversation",
    sectionId: "conversations",
  },
  {
    id: "search-conversation-daniel",
    label: "Daniel Okafor · Meridian",
    description: "Meeting requested · Last reply 47m ago",
    category: "conversation",
    sectionId: "conversations",
  },
  {
    id: "search-conversation-sofia",
    label: "Sofia Lindqvist · Nordkap",
    description: "Approval needed · Last reply 1h ago",
    category: "conversation",
    sectionId: "conversations",
  },
]

export function getSearchItems(): SearchItem[] {
  return searchLeads
}
