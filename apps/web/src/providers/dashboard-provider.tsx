import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { DashboardContext } from "@/providers/dashboard-context"
import {
  fetchDashboardSnapshot,
  getDemoStateFromUrl,
  resolveAlertAction,
} from "@/services/mock/dashboard-service"
import {
  API_MODE,
  connectPipelineEvents,
  disconnectPipelineEvents,
  getAgentStatus,
  getAgentRules,
  getAlerts,
  getAuditLogs,
  getConversations,
  getMetrics,
  getRecentInbound,
  getLeads,
  getPipelineConnectionStatus,
  importLeads as importLeadsApi,
  setGlobalSendingPaused,
  simulateInboundReply,
  subscribePipelineConnection,
  subscribePipelineTrace,
  submitAlertAction,
  updateAgentRules,
} from "@/services/api"
import { toPriorityAlert } from "@/services/mock/conversations-data"
import type {
  AlertAction,
  AlertStatus,
  DashboardDemoState,
  DashboardLoadState,
  DashboardMetric,
  DashboardSnapshot,
  PriorityAlert as DashboardPriorityAlert,
  ActivityEvent,
} from "@/types/dashboard"
import type { AgentRules, AnalyticsMetricsResponse, AuditLogEntry, Conversation, EmailMessage, Lead, LeadImportRow, PipelineTraceEvent, PriorityAlert as RelayPriorityAlert, SimulateInboundPayload } from "@/types/relay"
import type { PipelineConnectionStatus, SubmitAlertActionInput } from "@/services/api"

interface DashboardProviderProps {
  children: React.ReactNode
}

type FetchableState = Exclude<DashboardDemoState, "loading">

function initialsFromName(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("")
}

function mapKind(intent: Conversation["intent"]): DashboardPriorityAlert["kind"] {
  if (intent === "interested") return "interested"
  if (intent === "meeting_request") return "meeting"
  if (intent === "unsubscribe") return "opt-out"
  return "approval"
}

function mapStatus(status: Conversation["reviewStatus"]): AlertStatus {
  if (status === "approved") return "approved"
  if (status === "dismissed") return "dismissed"
  if (status === "taken_over") return "taken-over"
  return "pending"
}

function toDashboardAlert(conversation: Conversation): DashboardPriorityAlert {
  const lastInbound = [...conversation.messages].reverse().find((m) => m.direction === "inbound") ?? conversation.messages[conversation.messages.length - 1]
  return {
    id: `alert-${conversation.id}`,
    person: {
      name: conversation.leadName,
      initials: initialsFromName(conversation.leadName),
      role: "Lead",
      company: conversation.company,
    },
    email: conversation.leadEmail,
    kind: mapKind(conversation.intent),
    subject: conversation.subject,
    preview: lastInbound?.body.replace(/\s+/g, " ").slice(0, 120) ?? "",
    message: lastInbound?.body ?? "",
    draftReply: conversation.suggestedReply,
    receivedAt: lastInbound?.sentAt ?? conversation.updatedAt,
    status: mapStatus(conversation.reviewStatus),
  }
}

function toDashboardAlertFromRelay(alert: RelayPriorityAlert): DashboardPriorityAlert {
  const kind: DashboardPriorityAlert["kind"] =
    alert.intent === "interested"
      ? "interested"
      : alert.intent === "meeting_request"
        ? "meeting"
        : alert.intent === "unsubscribe"
          ? "opt-out"
          : "approval"
  const status: DashboardPriorityAlert["status"] =
    alert.status === "taken_over"
      ? "taken-over"
      : alert.status === "needs_review"
        ? "pending"
        : alert.status
  return {
    id: alert.id,
    person: {
      name: alert.leadName,
      initials: initialsFromName(alert.leadName),
      role: "Lead",
      company: alert.company,
    },
    email: alert.leadEmail,
    kind,
    subject: alert.subject,
    preview: alert.preview,
    message: alert.preview,
    draftReply: alert.suggestedReply,
    receivedAt: alert.receivedAt,
    status,
  }
}

function updatePendingMetric(
  metrics: DashboardMetric[],
  pendingCount: number,
): DashboardMetric[] {
  return metrics.map((metric) => {
    if (metric.id !== "pending-approvals") return metric

    return {
      ...metric,
      value: pendingCount,
      trend:
        pendingCount === 0
          ? { direction: "flat", value: "0", label: "Queue is clear" }
          : metric.trend,
    }
  })
}

function mergeSnapshot(
  base: DashboardSnapshot,
  conversations: Conversation[],
): DashboardSnapshot {
  const alerts = conversations.map(toDashboardAlert)
  const pendingCount = alerts.filter((a) => a.status === "pending").length
  return {
    ...base,
    alerts,
    metrics: updatePendingMetric(base.metrics, pendingCount),
  }
}

function metricsWithBackendValues(
  metrics: DashboardMetric[],
  source: AnalyticsMetricsResponse["metrics"],
): DashboardMetric[] {
  const unavailableTrend = {
    direction: "flat" as const,
    value: "—",
    label: "No comparison data",
  }
  return metrics.map((metric) => {
    if (metric.id === "emails-sent") {
      return {
        ...metric,
        label: "Outbound submitted",
        value: source.outboundMessagesSubmitted,
        trend: unavailableTrend,
        sparkline: [],
      }
    }
    if (metric.id === "replies-received") {
      return {
        ...metric,
        label: "Inbound replies",
        value: source.inboundReplies,
        trend: unavailableTrend,
        sparkline: [],
      }
    }
    if (metric.id === "interested-leads") {
      return { ...metric, value: source.interestedLeads, trend: unavailableTrend, sparkline: [] }
    }
    if (metric.id === "pending-approvals") {
      return { ...metric, value: source.pendingApprovals, trend: unavailableTrend, sparkline: [] }
    }
    return metric
  })
}

function toActivityEvent(log: AuditLogEntry): ActivityEvent {
  const isSending = log.event.toLowerCase().includes("outbound") ||
    log.event.toLowerCase().includes("email")
  return {
    id: log.id,
    kind: "handled",
    category: isSending ? "sending" : "agent",
    title: log.event,
    description: log.classification
      ? `${log.classification} · ${log.outcome}`
      : `Outcome: ${log.outcome}`,
    actor: log.source,
    occurredAt: log.timestamp,
  }
}

export function DashboardProvider({ children }: DashboardProviderProps) {
  const [demoState] = useState<DashboardDemoState>(() => getDemoStateFromUrl())
  const [overrideState, setOverrideState] = useState<FetchableState | null>(null)
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null)
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [recentInbound, setRecentInbound] = useState<EmailMessage[]>([])
  const [backendAlerts, setBackendAlerts] = useState<RelayPriorityAlert[] | null>(null)
  const [loadState, setLoadState] = useState<DashboardLoadState>("loading")
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [isUpdatingSystem, setIsUpdatingSystem] = useState(false)
  const [resolvingAlertId, setResolvingAlertId] = useState<string | null>(null)
  const [leads, setLeads] = useState<Lead[]>([])
  const [agentRules, setAgentRules] = useState<AgentRules | null>(null)
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([])
  const [pipelineEvents, setPipelineEvents] = useState<PipelineTraceEvent[]>([])
  const [pipelineConnectionStatus, setPipelineConnectionStatus] = useState<PipelineConnectionStatus>(getPipelineConnectionStatus())
  const [isSimulatingInbound, setIsSimulatingInbound] = useState(false)
  const requestId = useRef(0)

  const load = useCallback(
    async (state: FetchableState, mode: "initial" | "refresh") => {
      const currentRequest = ++requestId.current

      if (mode === "refresh") {
        setIsRefreshing(true)
      } else {
        setLoadState("loading")
      }
      setErrorMessage(null)

      try {
        const [data, conversationData, leadsData, rulesData, logsData, alertsData, systemStatus, metricsData, inboundData] = await Promise.all([
          fetchDashboardSnapshot(state),
          getConversations(),
          getLeads().catch(() => [] as Lead[]),
          getAgentRules().catch(() => null),
          getAuditLogs(),
          API_MODE === "backend" ? getAlerts() : Promise.resolve(null),
          API_MODE === "backend" ? getAgentStatus() : Promise.resolve(null),
          API_MODE === "backend" ? getMetrics() : Promise.resolve(null),
          getRecentInbound(),
        ])
        if (currentRequest !== requestId.current) return

        setConversations(conversationData)
        setRecentInbound(inboundData)
        setBackendAlerts(alertsData)
        setLeads(leadsData)
        setAgentRules(rulesData)
        setAuditLogs(logsData)
        const merged = mergeSnapshot(
          {
            ...data,
            system: { ...data.system, lastUpdatedAt: data.generatedAt },
          },
          conversationData,
        )
        if (alertsData) merged.alerts = alertsData.map(toDashboardAlertFromRelay)
        if (systemStatus) {
          merged.system = {
            ...merged.system,
            state: systemStatus.state,
            lastUpdatedAt: systemStatus.updatedAt,
          }
        }
        if (metricsData) {
          merged.metrics = metricsWithBackendValues(merged.metrics, metricsData.metrics)
        }
        if (API_MODE === "backend") {
          merged.activity = logsData.slice(0, 20).map(toActivityEvent)
          merged.deliverability = {
            inboxRate: 0,
            healthyDomains: 0,
            totalDomains: 0,
            note: "Deliverability metrics are not available from the backend API.",
            domains: [],
          }
        }
        setSnapshot(merged)
        setLoadState("ready")
      } catch (error) {
        if (currentRequest !== requestId.current) return

        setErrorMessage(
          error instanceof Error
            ? error.message
            : "Something went wrong while loading your workspace.",
        )
        if (mode === "initial") {
          setSnapshot(null)
        }
        setLoadState((current) => mode === "initial" || current === "loading" ? "error" : current)
      } finally {
        if (currentRequest === requestId.current) {
          setIsRefreshing(false)
        }
      }
    },
    [],
  )

  useEffect(() => {
    if (demoState === "loading" && overrideState === null) {
      return
    }

    const state: FetchableState =
      overrideState ?? (demoState === "loading" ? "default" : demoState)

    // The provider owns loading/error state for the initial snapshot fetch.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(state, "initial")
  }, [demoState, overrideState, load])

  useEffect(() => {
    const traceSub = subscribePipelineTrace((event) => {
      setPipelineEvents((previous) => [...previous, event].slice(-200))
    })
    const connSub = subscribePipelineConnection((status) => {
      setPipelineConnectionStatus(status)
    })

    if (API_MODE === "backend") {
      connectPipelineEvents()
    }

    return () => {
      traceSub.unsubscribe()
      connSub.unsubscribe()
      if (API_MODE === "backend") {
        disconnectPipelineEvents()
      }
    }
  }, [])

  const refresh = useCallback(() => {
    const state: FetchableState =
      overrideState ?? (demoState === "loading" ? "default" : demoState)

    void load(state, "refresh")
  }, [demoState, load, overrideState])

  useEffect(() => {
    if (API_MODE !== "backend" || pipelineEvents.length === 0) return
    const timer = window.setTimeout(refresh, 1000)
    return () => window.clearTimeout(timer)
  }, [pipelineEvents, refresh])

  const retry = useCallback(() => {
    if (demoState === "error" && overrideState === null) {
      setOverrideState("default")
      return
    }

    const state: FetchableState = demoState === "loading" ? "default" : demoState
    void load(state, "initial")
  }, [demoState, load, overrideState])

  const refreshConversations = useCallback(async () => {
    const next = await getConversations()
    setConversations(next)
    setSnapshot((previous) => (previous ? mergeSnapshot(previous, next) : previous))
  }, [])

  const refreshLeads = useCallback(async () => {
    const next = await getLeads()
    setLeads(next)
  }, [])

  const refreshAgentRules = useCallback(async () => {
    const next = await getAgentRules()
    setAgentRules(next)
  }, [])

  const refreshAuditLogs = useCallback(async () => {
    const next = await getAuditLogs()
    setAuditLogs(next)
  }, [])

  const importLeads = useCallback(async (rows: LeadImportRow[]) => {
    const result = await importLeadsApi(rows)
    await Promise.all([refreshLeads(), refreshAuditLogs()])
    return result
  }, [refreshLeads, refreshAuditLogs])

  const saveAgentRules = useCallback(async (rules: AgentRules) => {
    const next = await updateAgentRules(rules)
    setAgentRules(next)
    await refreshAuditLogs()
    return next
  }, [refreshAuditLogs])

  const clearPipelineEvents = useCallback(() => {
    setPipelineEvents([])
  }, [])

  const applyConversationUpdate = useCallback((updated: Conversation, action: AlertAction | "edit" | "takeover", actor = "Maya Chen") => {
    const normalizedAction = action === "takeover" ? "take-over" : action
    setConversations((previous) => {
      const next = previous.map((c) => (c.id === updated.id ? updated : c))
      setSnapshot((snap) => {
        if (!snap) return snap
        const occurredAt = updated.updatedAt
        const title =
          normalizedAction === "approve"
            ? `Draft approved for ${updated.leadName}`
            : normalizedAction === "edit"
              ? `Reply draft updated for ${updated.leadName}`
              : normalizedAction === "take-over"
                ? `${actor} took over the thread with ${updated.leadName}`
                : `Alert dismissed for ${updated.leadName}`
        const description =
          normalizedAction === "approve"
            ? `${updated.company} · Human approval recorded; no email sent`
            : normalizedAction === "edit"
              ? `${updated.company} · Edited draft saved; no email sent`
              : normalizedAction === "take-over"
                ? `${updated.company} · Human takeover active`
                : `${updated.company} · Removed from review queue`
        const humanTakeovers =
          normalizedAction === "take-over" && !snap.system.humanTakeovers.some((t) => t.id === `takeover-${updated.id}`)
            ? [
                ...snap.system.humanTakeovers,
                {
                  id: `takeover-${updated.id}`,
                  name: updated.leadName,
                  initials: initialsFromName(updated.leadName),
                  company: updated.company,
                  owner: actor,
                  since: occurredAt,
                },
              ]
            : snap.system.humanTakeovers

        return mergeSnapshot(
          {
            ...snap,
            activity: [
              {
                id: `activity-${updated.id}-${Date.now()}`,
                kind: "handled",
                category: "agent",
                title,
                description,
                actor,
                occurredAt,
              },
              ...snap.activity,
            ],
            system: { ...snap.system, humanTakeovers, lastUpdatedAt: occurredAt },
          },
          next,
        )
      })
      return next
    })
  }, [])

  const submitConversationAction = useCallback(async (alertId: string, input: SubmitAlertActionInput) => {
    setResolvingAlertId(alertId)
    try {
      const result = await submitAlertAction(alertId, input)
      applyConversationUpdate(result.conversation, input.action)
      if (API_MODE === "backend") {
        setBackendAlerts((previous) => previous?.map((alert) => alert.id === alertId ? result.alert : alert) ?? null)
        setSnapshot((previous) => previous
          ? {
              ...previous,
              alerts: previous.alerts.map((alert) =>
                alert.id === alertId ? toDashboardAlertFromRelay(result.alert) : alert,
              ),
            }
          : previous)
      }
      void refreshAuditLogs()
      void refreshLeads()
      return result
    } finally {
      setResolvingAlertId(null)
    }
  }, [applyConversationUpdate, refreshAuditLogs, refreshLeads])

  const resolveAlert = useCallback(
    async (alertId: string, action: AlertAction, finalReply?: string) => {
      if (API_MODE === "backend") {
        const alert = backendAlerts?.find((item) => item.id === alertId)
        if (!alert) throw new Error("Alert not found.")
        const input: SubmitAlertActionInput =
          action === "approve"
            ? { action: "approve", finalReply: finalReply ?? alert.suggestedReply }
            : action === "take-over"
              ? { action: "takeover" }
              : { action: "dismiss" }
        await submitConversationAction(alertId, input)
        return
      }
      // Keep existing Overview dialog working by routing through shared action path.
      const conversationId = alertId.replace(/^alert-/, "")
      const conversation = conversations.find((c) => c.id === conversationId || `alert-${c.id}` === alertId)
      if (!conversation) {
        // fallback to legacy behavior
        setResolvingAlertId(alertId)
        try {
          await resolveAlertAction(alertId, action)
        } finally {
          setResolvingAlertId(null)
        }
        return
      }

      const input: SubmitAlertActionInput =
        action === "approve"
          ? { action: "approve", finalReply: finalReply ?? conversation.suggestedReply }
          : action === "take-over"
            ? { action: "takeover" }
            : { action: "dismiss" }
      await submitConversationAction(`alert-${conversation.id}`, input)
    },
    [backendAlerts, conversations, submitConversationAction],
  )

  const setSendingPaused = useCallback(async (paused: boolean) => {
    setIsUpdatingSystem(true)

    try {
      const result = await setGlobalSendingPaused(paused)
      const state = result.state
      const occurredAt = result.updatedAt ?? new Date().toISOString()

      setSnapshot((previous) => {
        if (!previous) return previous

        return {
          ...previous,
          system: {
            ...previous.system,
            state,
            lastUpdatedAt: occurredAt,
          },
          activity: result.source === "mock"
            ? [
                {
                  id: `activity-sending-${Date.now()}`,
                  kind: "pause",
                  category: "agent",
                  title: paused ? "All automated sending paused" : "Automated sending resumed",
                  description: paused
                    ? "Paused by operator · Replies still arrive"
                    : "Resumed by operator · Daily cap continues",
                  actor: "Maya Chen",
                  occurredAt,
                },
                ...previous.activity,
              ]
            : previous.activity,
        }
      })
      if (result.source === "backend") void refresh()
    } finally {
      setIsUpdatingSystem(false)
    }
  }, [refresh])



  const simulateInbound = useCallback(async (payload: SimulateInboundPayload) => {
    setIsSimulatingInbound(true)
    try {
      const result = await simulateInboundReply(payload)
      if (result.source === "mock" && result.conversation) {
        const updated = result.conversation
        setConversations((previous) => {
          const exists = previous.some((c) => c.id === updated.id)
          const next = exists ? previous.map((c) => (c.id === updated.id ? updated : c)) : [updated, ...previous]
          setSnapshot((snap) => {
            if (!snap) return snap
            const occurredAt = updated.updatedAt
            return mergeSnapshot(
              {
                ...snap,
                activity: [
                  {
                    id: `activity-inbound-${updated.id}-${Date.now()}`,
                    kind: "reply",
                    category: "sending",
                    title: `Inbound reply received from ${updated.leadName}`,
                    description: `${updated.company} · ${updated.intent.replace(/_/g, " ")} (mock simulation)`,
                    actor: "System",
                    occurredAt,
                  },
                  ...snap.activity,
                ],
                system: { ...snap.system, lastUpdatedAt: occurredAt },
              },
              next,
            )
          })
          return next
        })
      } else if (result.source === "backend") {
        // Best-effort refresh; backend processing may still be in flight.
        void refreshConversations().catch(() => {
          // Leave state unchanged; drawer shows pending/unsupported state.
        })
        void refreshAuditLogs().catch(() => {})
      }
      void refreshLeads().catch(() => {})
      void refreshAuditLogs().catch(() => {})
      return result
    } finally {
      setIsSimulatingInbound(false)
    }
  }, [refreshConversations, refreshLeads, refreshAuditLogs])

  const relayAlerts = useMemo(
    () => API_MODE === "backend" ? backendAlerts ?? [] : conversations.map(toPriorityAlert),
    [backendAlerts, conversations],
  )

  const pendingAlertCount = API_MODE === "backend"
    ? (backendAlerts ?? []).filter((alert) => alert.status === "needs_review").length
    : conversations.filter((c) => c.reviewStatus === "needs_review").length

  const value = useMemo(
    () => ({
      snapshot,
      loadState,
      demoState,
      errorMessage,
      isRefreshing,
      isUpdatingSystem,
      resolvingAlertId,
      pendingAlertCount,
      conversations,
      recentInbound,
      relayAlerts,
      leads,
      agentRules,
      auditLogs,
      pipelineEvents,
      pipelineConnectionStatus,
      isSimulatingInbound,
      refresh,
      retry,
      resolveAlert,
      setSendingPaused,
      refreshConversations,
      submitConversationAction,
      simulateInbound,
      clearPipelineEvents,
      refreshLeads,
      importLeads,
      refreshAgentRules,
      saveAgentRules,
      refreshAuditLogs,
    }),
    [
      snapshot,
      loadState,
      demoState,
      errorMessage,
      isRefreshing,
      isUpdatingSystem,
      resolvingAlertId,
      pendingAlertCount,
      conversations,
      recentInbound,
      relayAlerts,
      leads,
      agentRules,
      auditLogs,
      pipelineEvents,
      pipelineConnectionStatus,
      isSimulatingInbound,
      refresh,
      retry,
      resolveAlert,
      setSendingPaused,
      refreshConversations,
      submitConversationAction,
      simulateInbound,
      clearPipelineEvents,
      refreshLeads,
      importLeads,
      refreshAgentRules,
      saveAgentRules,
      refreshAuditLogs,
    ],
  )

  return (
    <DashboardContext.Provider value={value}>
      {children}
    </DashboardContext.Provider>
  )
}
