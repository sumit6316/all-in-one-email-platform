import {
  ChartColumn,
  BookOpenText,
  Inbox,
  LayoutDashboard,
  Mail,
  MessagesSquare,
  Settings,
  Users,
  Waypoints,
  type LucideIcon,
} from "lucide-react"

export type SectionId =
  | "overview"
  | "alerts"
  | "conversations"
  | "leads"
  | "knowledge"
  | "accounts"
  | "analytics"
  | "agent"
  | "settings"

export interface NavItem {
  id: SectionId
  label: string
  icon: LucideIcon
  description: string
  badge?: number | "pending-alerts"
}

export interface NavGroup {
  label: string
  items: NavItem[]
}

export const navigationGroups: NavGroup[] = [
  {
    label: "Workspace",
    items: [
      {
        id: "overview",
        label: "Overview",
        icon: LayoutDashboard,
        description: "Your workspace at a glance — sending activity, replies and agent health.",
      },
      {
        id: "alerts",
        label: "Priority Alerts",
        icon: Inbox,
        description: "Replies that need a decision: approvals, meeting requests and opt-outs.",
        badge: "pending-alerts",
      },
      {
        id: "conversations",
        label: "Conversations",
        icon: MessagesSquare,
        description: "Every reply thread Scout is handling, in one place.",
        badge: 12,
      },
      {
        id: "leads",
        label: "Leads",
        icon: Users,
        description: "Contacts, enrichment status and sequence membership.",
      },
      {
        id: "knowledge",
        label: "Knowledge Base",
        icon: BookOpenText,
        description: "Manage tenant knowledge sources and their human approval status.",
      },
      {
        id: "accounts",
        label: "Email Accounts",
        icon: Mail,
        description: "Connect and manage tenant Gmail accounts.",
      },
      {
        id: "analytics",
        label: "Analytics",
        icon: ChartColumn,
        description: "Reply quality, pipeline movement and sending performance.",
      },
    ],
  },
  {
    label: "Agent",
    items: [
      {
        id: "agent",
        label: "Agent Configuration",
        icon: Waypoints,
        description: "Playbooks, guardrails and the rules Scout follows.",
      },
      {
        id: "settings",
        label: "Settings",
        icon: Settings,
        description: "Workspace preferences, sending domains and team access.",
      },
    ],
  },
]

export const allNavItems = navigationGroups.flatMap((group) => group.items)

export function getNavItem(id: SectionId): NavItem {
  return allNavItems.find((item) => item.id === id) ?? allNavItems[0]
}
