import { CloudOff, Inbox } from "lucide-react"
import { EmptyState } from "@/components/common/empty-state"
import { Panel } from "@/components/common/panel"
import { Button } from "@/components/ui/button"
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
import { formatRelative, formatUpdatedAt } from "@/lib/format"
import { API_MODE } from "@/services/api"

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
    recentInbound,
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

      {errorMessage && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-caption text-destructive">
          Could not refresh the workspace: {errorMessage}
        </p>
      )}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px] xl:items-start">
        <div className="min-w-0 space-y-5">
          <Panel
            title="Recently imported emails"
            action={<Button variant="outline" size="sm" onClick={() => onNavigate("conversations")}>View conversations</Button>}
          >
            {recentInbound.length === 0 ? (
              <EmptyState icon={Inbox} title="No inbound emails yet" description="Manually sync a connected Gmail account to import messages." />
            ) : (
              <ul>
                {recentInbound.map((message) => (
                  <li key={message.id} className="border-b border-line px-4 py-3 last:border-b-0 sm:px-5">
                    <div className="flex items-start justify-between gap-3">
                      <p className="truncate text-caption font-medium text-foreground">{message.fromEmail}</p>
                      <time className="shrink-0 text-meta text-ink-muted" dateTime={message.sentAt}>{formatRelative(message.sentAt)}</time>
                    </div>
                    <p className="truncate text-body text-foreground">{message.subject}</p>
                    {message.body && <p className="truncate text-caption text-ink-soft">{message.body}</p>}
                  </li>
                ))}
              </ul>
            )}
            {recentInbound.length === 25 && <p className="px-4 py-2 text-meta text-ink-soft">Showing the 25 most recently imported inbound emails.</p>}
          </Panel>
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
          {API_MODE === "backend" ? "Imported messages are shown after manual sync." : "Preview build · Sample workspace data, not a live inbox."}
        </p>
        <p className="font-mono text-meta uppercase tracking-[0.13em] text-ink-muted">
          {formatUpdatedAt(snapshot.system.lastUpdatedAt)}
        </p>
      </footer>
    </div>
  )
}
