import { useState } from "react"
import { ArrowUpRight, Inbox } from "lucide-react"
import { AlertReviewDialog } from "@/components/dashboard/alert-review-dialog"
import { AlertKindBadge } from "@/components/dashboard/alert-kind-badge"
import { alertKindMeta } from "@/config/alert-kinds"
import { EmptyState } from "@/components/common/empty-state"
import { Panel } from "@/components/common/panel"
import { PersonAvatar } from "@/components/common/person-avatar"
import { Button } from "@/components/ui/button"
import type { SectionId } from "@/config/navigation"
import { formatRelativeShort } from "@/lib/format"
import type { PriorityAlert } from "@/types/dashboard"

interface PriorityAlertsProps {
  alerts: PriorityAlert[]
  onNavigate: (section: SectionId) => void
}

export function PriorityAlerts({ alerts, onNavigate }: PriorityAlertsProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [reviewOpen, setReviewOpen] = useState(false)
  const pendingAlerts = alerts.filter((alert) => alert.status === "pending")
  const selectedAlert =
    alerts.find((alert) => alert.id === selectedId) ?? null

  const openAlert = (alert: PriorityAlert) => {
    setSelectedId(alert.id)
    setReviewOpen(true)
  }

  return (
    <>
      <Panel
        title="Priority alerts"
        count={pendingAlerts.length}
        action={
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onNavigate("alerts")}
            className="-mr-1 h-8 gap-1 rounded-md px-2 text-meta text-ink-soft hover:bg-accent hover:text-foreground"
          >
            View all
            <ArrowUpRight className="size-3" aria-hidden="true" />
          </Button>
        }
      >
        {pendingAlerts.length === 0 ? (
          <EmptyState
            icon={Inbox}
            title="Your alert queue is clear"
            description="Scout will surface interested replies, meeting requests and approval checks here."
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => onNavigate("conversations")}
                className="h-8 border-line bg-card text-meta"
              >
                Open conversations
              </Button>
            }
          />
        ) : (
          <ul>
            {pendingAlerts.slice(0, 4).map((alert) => {
              const meta = alertKindMeta[alert.kind]

              return (
                <li
                  key={alert.id}
                  className="border-b border-line last:border-b-0"
                >
                  <button
                    type="button"
                    onClick={() => openAlert(alert)}
                    aria-label={`Review alert from ${alert.person.name}: ${alert.subject}`}
                    className="group flex w-full items-start gap-3 px-4 py-3.5 text-left transition-colors hover:bg-accent/35 focus-visible:ring-2 focus-visible:ring-ring/35 focus-visible:ring-inset focus-visible:outline-none sm:px-5"
                  >
                    <PersonAvatar
                      initials={alert.person.initials}
                      tone={meta.avatarTone}
                    />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-1.5">
                        <span className="truncate text-body font-medium text-foreground">
                          {alert.person.name}
                        </span>
                        <span className="text-label text-line" aria-hidden="true">
                          ·
                        </span>
                        <span className="truncate text-meta text-ink-soft">
                          {alert.person.company}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-body font-medium text-foreground">
                        {alert.subject}
                      </p>
                      <p className="mt-0.5 truncate text-caption text-ink-soft">
                        {alert.preview}
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-col items-end gap-2 pl-1">
                      <div className="flex items-center gap-1">
                        <span className="font-mono text-meta text-ink-muted">
                          {formatRelativeShort(alert.receivedAt)}
                        </span>
                        <ArrowUpRight
                          className="size-4 text-ink-muted transition-all group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-ink-soft"
                          strokeWidth={1.8}
                          aria-hidden="true"
                        />
                      </div>
                      <AlertKindBadge kind={alert.kind} />
                    </div>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </Panel>

      <AlertReviewDialog
        alert={selectedAlert}
        open={reviewOpen}
        onOpenChange={setReviewOpen}
      />
    </>
  )
}
