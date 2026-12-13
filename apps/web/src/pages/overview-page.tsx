import { CloudOff } from "lucide-react"
import { AgentStatusPanel } from "@/components/dashboard/agent-status-panel"
import { DashboardError } from "@/components/dashboard/dashboard-error"
import { DashboardSkeleton } from "@/components/dashboard/dashboard-skeleton"
import { DeliverabilityPanel } from "@/components/dashboard/deliverability-panel"
import { MetricsStrip } from "@/components/dashboard/metrics-strip"
import { PageIntro } from "@/components/dashboard/page-intro"
import { PriorityAlerts } from "@/components/dashboard/priority-alerts"
import { RecentActivity } from "@/components/dashboard/recent-activity"
import type { SectionId } from "@/config/navigation"
import { useDashboard } from "@/hooks/use-dashboard"
import { formatUpdatedAt } from "@/lib/format"

interface OverviewPageProps {
  onNavigate: (section: SectionId) => void
}

export function OverviewPage({ onNavigate }: OverviewPageProps) {
  const {
    snapshot,
    loadState,
    errorMessage,
    isRefreshing,
    pendingAlertCount,
    refresh,
    retry,
  } = useDashboard()

  if (loadState === "loading") {
    return <DashboardSkeleton />
  }

  if (loadState === "error" || !snapshot) {
    return <DashboardError message={errorMessage} onRetry={retry} />
  }

  const isPaused = snapshot.system.state === "paused"

  return (
    <div className="space-y-6">
      <PageIntro
        pendingAlertCount={pendingAlertCount}
        isPaused={isPaused}
        isRefreshing={isRefreshing}
        onRefresh={refresh}
        onNavigate={onNavigate}
      />

      <MetricsStrip metrics={snapshot.metrics} />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px] xl:items-start">
        <div className="min-w-0 space-y-5">
          <PriorityAlerts alerts={snapshot.alerts} onNavigate={onNavigate} />
          <RecentActivity activity={snapshot.activity} />
        </div>

        <div className="min-w-0 space-y-5">
          <AgentStatusPanel system={snapshot.system} />
          <DeliverabilityPanel deliverability={snapshot.deliverability} />
        </div>
      </div>

      <footer className="flex flex-col gap-2 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-center gap-1.5 text-meta text-ink-soft">
          <CloudOff
            className="size-3.5 shrink-0"
            strokeWidth={1.8}
            aria-hidden="true"
          />
          Preview build · Sample workspace data, not a live inbox.
        </p>
        <p className="font-mono text-meta uppercase tracking-[0.13em] text-ink-muted">
          {formatUpdatedAt(snapshot.system.lastUpdatedAt)}
        </p>
      </footer>
    </div>
  )
}
