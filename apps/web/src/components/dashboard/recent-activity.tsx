import { useState } from "react"
import {
  Activity,
  CheckCheck,
  CornerUpLeft,
  FilePenLine,
  Pause,
  Send,
  ShieldCheck,
  Upload,
  type LucideIcon,
} from "lucide-react"
import { EmptyState } from "@/components/common/empty-state"
import { Panel } from "@/components/common/panel"
import { formatRelativeShort } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { ActivityCategory, ActivityEvent, ActivityKind } from "@/types/dashboard"

interface RecentActivityProps {
  activity: ActivityEvent[]
}

type ActivityFilter = "all" | ActivityCategory

const filters: Array<{ id: ActivityFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "sending", label: "Sending" },
  { id: "replies", label: "Replies" },
  { id: "agent", label: "Agent" },
]

const activityIcons: Record<ActivityKind, LucideIcon> = {
  sent: Send,
  reply: CornerUpLeft,
  pause: Pause,
  import: Upload,
  draft: FilePenLine,
  deliverability: ShieldCheck,
  handled: CheckCheck,
}

const activityIconClasses: Record<ActivityKind, string> = {
  sent: "bg-muted text-ink-soft",
  reply: "bg-sage-soft text-sage-strong",
  pause: "bg-gold-soft text-gold-strong",
  import: "bg-muted text-ink-soft",
  draft: "bg-gold-soft text-gold-strong",
  deliverability: "bg-sage-soft text-sage-strong",
  handled: "bg-sage-soft text-sage-strong",
}

export function RecentActivity({ activity }: RecentActivityProps) {
  const [filter, setFilter] = useState<ActivityFilter>("all")
  const filteredActivity =
    filter === "all"
      ? activity
      : activity.filter((event) => event.category === filter)

  return (
    <Panel
      title="Recent activity"
      action={
        <div
          role="group"
          aria-label="Filter recent activity"
          className="flex items-center gap-0.5 rounded-md bg-muted/80 p-0.5"
        >
          {filters.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={filter === item.id}
              onClick={() => setFilter(item.id)}
              className={cn(
                "h-7 rounded-[4px] px-2.5 text-label font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring/35 focus-visible:outline-none",
                filter === item.id
                  ? "bg-card text-foreground shadow-[0_1px_2px_rgba(36,37,34,0.08)]"
                  : "text-ink-soft hover:text-foreground",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      }
    >
      {filteredActivity.length === 0 ? (
        <EmptyState
          icon={Activity}
          title={activity.length === 0 ? "No activity yet" : "Nothing in this view"}
          description={
            activity.length === 0
              ? "Once Scout starts sending and receiving replies, the timeline will fill in here."
              : "Try a different filter to see what Scout has been working on."
          }
        />
      ) : (
        <ul>
          {filteredActivity.map((event) => {
            const Icon = activityIcons[event.kind]

            return (
              <li
                key={event.id}
                className="flex items-start gap-3 border-b border-line px-4 py-3.5 last:border-b-0 sm:px-5"
              >
                <span
                  className={cn(
                    "mt-0.5 grid size-7 shrink-0 place-items-center rounded-[6px]",
                    activityIconClasses[event.kind],
                  )}
                  aria-hidden="true"
                >
                  <Icon className="size-3.5" strokeWidth={1.9} />
                </span>

                <div className="min-w-0 flex-1">
                  <p className="text-body leading-snug font-medium text-foreground">
                    {event.title}
                  </p>
                  <p className="mt-0.5 truncate text-caption text-ink-soft">
                    {event.description}
                  </p>
                </div>

                <div className="flex shrink-0 flex-col items-end pl-1">
                  <span className="font-mono text-meta text-ink-muted">
                    {formatRelativeShort(event.occurredAt)}
                  </span>
                  <span className="mt-0.5 text-meta text-ink-muted">
                    {event.actor}
                  </span>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </Panel>
  )
}
