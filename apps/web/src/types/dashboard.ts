/**
 * UI view models for the dashboard demo.
 *
 * These are intentionally not API response schemas. Response shapes for
 * /api/metrics, /api/alerts and /api/system/status are still marked
 * "PENDING BACKEND CONFIRMATION" in docs/CONTRACT.md.
 */

export type MetricId =
  | "emails-sent"
  | "replies-received"
  | "interested-leads"
  | "pending-approvals"

export type MetricTone = "ink" | "sage" | "gold" | "clay"

export type TrendDirection = "up" | "down" | "flat"

export interface MetricTrend {
  direction: TrendDirection
  value: string
  label: string
}

export interface DashboardMetric {
  id: MetricId
  label: string
  value: number
  trend: MetricTrend
  tone: MetricTone
  sparkline: number[]
}

export type AlertKind = "interested" | "meeting" | "approval" | "opt-out"

export type AlertStatus = "pending" | "approved" | "taken-over" | "dismissed"

export interface AlertPerson {
  name: string
  initials: string
  role: string
  company: string
}

export interface PriorityAlert {
  id: string
  person: AlertPerson
  email: string
  kind: AlertKind
  subject: string
  preview: string
  message: string
  draftReply: string
  receivedAt: string
  status: AlertStatus
}

export type AlertAction = "approve" | "take-over" | "dismiss"

export type ActivityKind =
  | "sent"
  | "reply"
  | "pause"
  | "import"
  | "draft"
  | "deliverability"
  | "handled"

export type ActivityCategory = "sending" | "replies" | "agent"

export interface ActivityEvent {
  id: string
  kind: ActivityKind
  category: ActivityCategory
  title: string
  description: string
  actor: string
  occurredAt: string
}

export type AgentRunState = "running" | "paused" | "error"

export interface HumanTakeover {
  id: string
  name: string
  initials: string
  company: string
  owner: string
  since: string
}

export interface SystemStatus {
  agentName: string
  agentVersion: string
  state: AgentRunState
  sendingEmail: string
  sendingWindow: string
  dailyCap: number
  sentToday: number
  repliesHandled: number
  humanTakeovers: HumanTakeover[]
  lastUpdatedAt: string
}

export interface SendingDomain {
  name: string
  healthy: boolean
}

export interface DeliverabilitySummary {
  inboxRate: number
  healthyDomains: number
  totalDomains: number
  note: string
  domains: SendingDomain[]
}

export interface DashboardSnapshot {
  metrics: DashboardMetric[]
  alerts: PriorityAlert[]
  activity: ActivityEvent[]
  system: SystemStatus
  deliverability: DeliverabilitySummary
  generatedAt: string
}

export type DashboardDemoState = "default" | "loading" | "error" | "empty"

export type DashboardLoadState = "loading" | "ready" | "error"

export interface AlertResolution {
  alertId: string
  action: AlertAction
}
