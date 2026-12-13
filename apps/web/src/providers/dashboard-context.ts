import { createContext } from "react"
import type {
  AlertAction,
  DashboardDemoState,
  DashboardLoadState,
  DashboardSnapshot,
} from "@/types/dashboard"

export interface DashboardContextValue {
  snapshot: DashboardSnapshot | null
  loadState: DashboardLoadState
  demoState: DashboardDemoState
  errorMessage: string | null
  isRefreshing: boolean
  isUpdatingSystem: boolean
  resolvingAlertId: string | null
  pendingAlertCount: number
  refresh: () => void
  retry: () => void
  resolveAlert: (alertId: string, action: AlertAction) => Promise<void>
  setSendingPaused: (paused: boolean) => Promise<void>
}

export const DashboardContext = createContext<DashboardContextValue | null>(null)
