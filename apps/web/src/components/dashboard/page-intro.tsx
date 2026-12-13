import { Inbox, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { currentUser } from "@/services/mock/workspace-service"
import { formatLongDate, getGreeting } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { SectionId } from "@/config/navigation"

interface PageIntroProps {
  pendingAlertCount: number
  isPaused: boolean
  isRefreshing: boolean
  onRefresh: () => void
  onNavigate: (section: SectionId) => void
}

export function PageIntro({
  pendingAlertCount,
  isPaused,
  isRefreshing,
  onRefresh,
  onNavigate,
}: PageIntroProps) {
  const firstName = currentUser.name.split(" ")[0]

  const statusLine = isPaused
    ? "Sending is paused. Scout is still collecting replies and drafting responses."
    : pendingAlertCount > 0
      ? `Scout is running. ${pendingAlertCount} ${
          pendingAlertCount === 1 ? "reply needs" : "replies need"
        } a decision from you.`
      : "Scout is running. Your approval queue is clear."

  return (
    <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <p className="font-mono text-label uppercase tracking-[0.12em] text-ink-muted">
          Outreach workspace
          <span className="mx-1.5 text-line">·</span>
          {formatLongDate()}
        </p>
        <h2 className="mt-2 text-[28px] leading-[1.12] font-medium tracking-[-0.035em] text-foreground sm:text-[31px]">
          {getGreeting()}, {firstName}
          <span className="text-clay">.</span>
        </h2>
        <p className="mt-2 max-w-xl text-body leading-relaxed text-ink-soft">
          {statusLine}
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              onClick={onRefresh}
              disabled={isRefreshing}
              className="size-9 border-line bg-card text-ink-soft hover:bg-accent hover:text-foreground"
              aria-label="Refresh dashboard data"
            >
              <RefreshCw
                className={cn("size-4", isRefreshing && "animate-spin")}
                strokeWidth={1.8}
                aria-hidden="true"
              />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            Refresh data
          </TooltipContent>
        </Tooltip>

        <Button
          onClick={() => onNavigate("alerts")}
          variant={pendingAlertCount > 0 ? "default" : "outline"}
          className={cn(
            "h-9 gap-1.5 rounded-lg px-3 text-caption font-medium",
            pendingAlertCount > 0
              ? "bg-ink text-primary-foreground hover:bg-ink/90"
              : "border-line bg-card text-foreground hover:bg-accent",
          )}
        >
          <Inbox className="size-4" strokeWidth={1.9} aria-hidden="true" />
          {pendingAlertCount > 0
            ? `Review ${pendingAlertCount} ${pendingAlertCount === 1 ? "alert" : "alerts"}`
            : "Open alert queue"}
        </Button>
      </div>
    </div>
  )
}
