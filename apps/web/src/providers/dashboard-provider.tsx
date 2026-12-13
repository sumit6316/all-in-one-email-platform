import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { DashboardContext } from "@/providers/dashboard-context"
import {
  fetchDashboardSnapshot,
  getDemoStateFromUrl,
  resolveAlertAction,
  updateSendingPaused,
} from "@/services/mock/dashboard-service"
import type {
  AlertAction,
  AlertStatus,
  DashboardDemoState,
  DashboardLoadState,
  DashboardMetric,
  DashboardSnapshot,
} from "@/types/dashboard"

interface DashboardProviderProps {
  children: React.ReactNode
}

type FetchableState = Exclude<DashboardDemoState, "loading">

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

export function DashboardProvider({ children }: DashboardProviderProps) {
  const [demoState] = useState<DashboardDemoState>(() => getDemoStateFromUrl())
  const [overrideState, setOverrideState] = useState<FetchableState | null>(null)
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null)
  const [loadState, setLoadState] = useState<DashboardLoadState>("loading")
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [isUpdatingSystem, setIsUpdatingSystem] = useState(false)
  const [resolvingAlertId, setResolvingAlertId] = useState<string | null>(null)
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
        const data = await fetchDashboardSnapshot(state)
        if (currentRequest !== requestId.current) return

        setSnapshot({
          ...data,
          system: { ...data.system, lastUpdatedAt: data.generatedAt },
        })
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
          setLoadState("error")
        }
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

  const refresh = useCallback(() => {
    const state: FetchableState =
      overrideState ?? (demoState === "loading" ? "default" : demoState)

    void load(state, "refresh")
  }, [demoState, load, overrideState])

  const retry = useCallback(() => {
    if (demoState === "error" && overrideState === null) {
      setOverrideState("default")
      return
    }

    const state: FetchableState = demoState === "loading" ? "default" : demoState
    void load(state, "initial")
  }, [demoState, load, overrideState])

  const resolveAlert = useCallback(
    async (alertId: string, action: AlertAction) => {
      setResolvingAlertId(alertId)

      try {
        await resolveAlertAction(alertId, action)

        setSnapshot((previous) => {
          if (!previous) return previous

          const target = previous.alerts.find((alert) => alert.id === alertId)
          if (!target || target.status !== "pending") return previous

          const occurredAt = new Date().toISOString()
          const nextStatus: AlertStatus =
            action === "approve"
              ? "approved"
              : action === "take-over"
                ? "taken-over"
                : "dismissed"

          const alerts = previous.alerts.map((alert) =>
            alert.id === alertId ? { ...alert, status: nextStatus } : alert,
          )
          const pendingCount = alerts.filter(
            (alert) => alert.status === "pending",
          ).length

          const activityTitle =
            action === "approve"
              ? `Draft approved for ${target.person.name}`
              : action === "take-over"
                ? `Maya took over the thread with ${target.person.name}`
                : `Alert dismissed for ${target.person.name}`

          const activityDescription =
            action === "approve"
              ? `${target.person.company} · Sent by Maya Chen`
              : action === "take-over"
                ? `${target.person.company} · Human takeover active`
                : `${target.person.company} · Removed from the approval queue`

          const humanTakeovers =
            action === "take-over"
              ? [
                  ...previous.system.humanTakeovers,
                  {
                    id: `takeover-${alertId}`,
                    name: target.person.name,
                    initials: target.person.initials,
                    company: target.person.company,
                    owner: "Maya Chen",
                    since: occurredAt,
                  },
                ]
              : previous.system.humanTakeovers

          return {
            ...previous,
            alerts,
            activity: [
              {
                id: `activity-${alertId}-${Date.now()}`,
                kind: "handled",
                category: action === "approve" ? "sending" : "agent",
                title: activityTitle,
                description: activityDescription,
                actor: "Maya Chen",
                occurredAt,
              },
              ...previous.activity,
            ],
            system: {
              ...previous.system,
              humanTakeovers,
              lastUpdatedAt: occurredAt,
            },
            metrics: updatePendingMetric(previous.metrics, pendingCount),
          }
        })
      } finally {
        setResolvingAlertId(null)
      }
    },
    [],
  )

  const setSendingPaused = useCallback(async (paused: boolean) => {
    setIsUpdatingSystem(true)

    try {
      const state = await updateSendingPaused(paused)
      const occurredAt = new Date().toISOString()

      setSnapshot((previous) => {
        if (!previous) return previous

        return {
          ...previous,
          system: {
            ...previous.system,
            state,
            lastUpdatedAt: occurredAt,
          },
          activity: [
            {
              id: `activity-sending-${Date.now()}`,
              kind: "pause",
              category: "agent",
              title: paused
                ? "All automated sending paused"
                : "Automated sending resumed",
              description: paused
                ? "Paused by Maya Chen · Replies still arrive"
                : "Resumed by Maya Chen · Daily cap continues",
              actor: "Maya Chen",
              occurredAt,
            },
            ...previous.activity,
          ],
        }
      })
    } finally {
      setIsUpdatingSystem(false)
    }
  }, [])

  const pendingAlertCount =
    snapshot?.alerts.filter((alert) => alert.status === "pending").length ?? 0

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
      refresh,
      retry,
      resolveAlert,
      setSendingPaused,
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
      refresh,
      retry,
      resolveAlert,
      setSendingPaused,
    ],
  )

  return (
    <DashboardContext.Provider value={value}>
      {children}
    </DashboardContext.Provider>
  )
}
