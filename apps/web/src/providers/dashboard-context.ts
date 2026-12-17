import { createContext } from "react"
import type {
  AlertAction,
  DashboardDemoState,
  DashboardLoadState,
  DashboardSnapshot,
} from "@/types/dashboard"
import type { AgentRules, AuditLogEntry, Conversation, EmailMessage, Lead, LeadImportRow, LeadImportSummary, PipelineTraceEvent, PriorityAlert as RelayPriorityAlert, SimulateInboundPayload } from "@/types/relay"
import type { PipelineConnectionStatus, SimulateInboundResult, SubmitAlertActionInput, SubmitAlertActionResult } from "@/services/api"

export interface DashboardContextValue {
  snapshot: DashboardSnapshot | null
  loadState: DashboardLoadState
  demoState: DashboardDemoState
  errorMessage: string | null
  isRefreshing: boolean
  isUpdatingSystem: boolean
  resolvingAlertId: string | null
  pendingAlertCount: number
  conversations: Conversation[]
  recentInbound: EmailMessage[]
  relayAlerts: RelayPriorityAlert[]
  leads: Lead[]
  agentRules: AgentRules | null
  auditLogs: AuditLogEntry[]
  pipelineEvents: PipelineTraceEvent[]
  pipelineConnectionStatus: PipelineConnectionStatus
  isSimulatingInbound: boolean
  refresh: () => void
  retry: () => void
  resolveAlert: (alertId: string, action: AlertAction, finalReply?: string) => Promise<void>
  setSendingPaused: (paused: boolean) => Promise<void>
  refreshConversations: () => Promise<void>
  submitConversationAction: (alertId: string, input: SubmitAlertActionInput) => Promise<SubmitAlertActionResult>
  simulateInbound: (payload: SimulateInboundPayload) => Promise<SimulateInboundResult>
  clearPipelineEvents: () => void
  refreshLeads: () => Promise<void>
  importLeads: (rows: LeadImportRow[]) => Promise<LeadImportSummary>
  refreshAgentRules: () => Promise<void>
  saveAgentRules: (rules: AgentRules) => Promise<AgentRules>
  refreshAuditLogs: () => Promise<void>
}

export const DashboardContext = createContext<DashboardContextValue | null>(null)
