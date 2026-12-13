import { createDashboardSnapshot, createEmptyDashboardSnapshot } from "@/services/mock/data"
import type {
  AlertAction,
  DashboardDemoState,
  DashboardSnapshot,
  AgentRunState,
} from "@/types/dashboard"

/**
 * Mock implementation of the dashboard data source.
 *
 * The real service will live in src/services/api/ once the response schemas
 * for /api/metrics, /api/alerts and /api/system/status are confirmed in
 * docs/CONTRACT.md. Nothing here should be treated as an API contract.
 */

const NETWORK_DELAY_MS = 520
const DEMO_STATES: DashboardDemoState[] = ["default", "loading", "error", "empty"]

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms)
  })

export function getDemoStateFromUrl(
  search: string = window.location.search,
): DashboardDemoState {
  const value = new URLSearchParams(search).get("state")

  return DEMO_STATES.includes(value as DashboardDemoState)
    ? (value as DashboardDemoState)
    : "default"
}

export async function fetchDashboardSnapshot(
  state: Exclude<DashboardDemoState, "loading"> = "default",
): Promise<DashboardSnapshot> {
  await wait(NETWORK_DELAY_MS)

  if (state === "error") {
    throw new Error("The outreach service did not respond. Please try again.")
  }

  return state === "empty"
    ? createEmptyDashboardSnapshot()
    : createDashboardSnapshot()
}

export async function resolveAlertAction(
  _alertId: string,
  _action: AlertAction,
): Promise<void> {
  await wait(640)
}

export async function updateSendingPaused(
  paused: boolean,
): Promise<AgentRunState> {
  await wait(480)

  return paused ? "paused" : "running"
}
