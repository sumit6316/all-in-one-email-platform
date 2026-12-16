import { useState } from "react"
import { Loader2, Mail, Pause, Play, Waypoints } from "lucide-react"
import { Panel } from "@/components/common/panel"
import { PersonAvatar } from "@/components/common/person-avatar"
import { StatusDot } from "@/components/common/status-dot"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { useDashboard } from "@/hooks/use-dashboard"
import { cn } from "@/lib/utils"
import type { SystemStatus } from "@/types/dashboard"

interface AgentStatusPanelProps {
  system: SystemStatus
}

export function AgentStatusPanel({ system }: AgentStatusPanelProps) {
  const { setSendingPaused, isUpdatingSystem } = useDashboard()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [controlError, setControlError] = useState<string | null>(null)

  const isPaused = system.state === "paused"
  const isError = system.state === "error"
  const takeovers = system.humanTakeovers
  const capPercentage = Math.min(
    100,
    Math.round((system.sentToday / system.dailyCap) * 100),
  )

  const toggleSending = async () => {
    setControlError(null)

    try {
      await setSendingPaused(!isPaused)
    } catch (error) {
      setControlError(error instanceof Error ? error.message : "The sending control could not be updated.")
    }
  }

  return (
    <>
      <Panel
        title="Agent status"
        action={
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-[4px] px-2 py-1 text-label font-medium",
              isError
                ? "bg-clay-soft text-clay-strong"
                : isPaused
                  ? "bg-gold-soft text-gold-strong"
                  : "bg-sage-soft text-sage-strong",
            )}
          >
            <StatusDot tone={isError ? "clay" : isPaused ? "gold" : "sage"} pulse={!isPaused && !isError} />
            {isError ? "Error" : isPaused ? "Paused" : "Running"}
          </span>
        }
      >
        <div className="p-4 sm:p-5">
          <div className="flex items-center gap-3">
            <span
              className="grid size-9 shrink-0 place-items-center rounded-[8px] bg-clay-soft text-clay-strong"
              aria-hidden="true"
            >
              <Waypoints className="size-[18px]" strokeWidth={1.8} />
            </span>
            <div className="min-w-0">
              <p className="text-body font-medium text-foreground">
                {system.agentName}
              </p>
              <p className="mt-0.5 text-meta text-ink-soft">
                Outreach agent · v{system.agentVersion}
              </p>
            </div>
          </div>

          <div className="mt-3 flex items-center gap-1.5 text-meta text-ink-soft">
            <Mail className="size-3.5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
            <span className="truncate font-mono">{system.sendingEmail}</span>
          </div>

          <div className="mt-4">
            <div className="flex items-baseline justify-between gap-3 text-caption">
              <span className="text-ink-soft">Daily send cap</span>
              <span className="font-mono tabular-nums text-foreground">
                {system.sentToday}
                <span className="text-ink-muted"> / {system.dailyCap}</span>
              </span>
            </div>
            <Progress
              value={capPercentage}
              aria-label="Daily send cap used"
              className={cn(
                "mt-1.5 h-1.5 bg-[#eae7df]",
                isPaused ? "[&>div]:bg-gold" : "[&>div]:bg-ink",
              )}
            />
          </div>

          <div className="mt-4 grid grid-cols-2 border-y border-line py-3">
            <div className="pr-3">
              <p className="text-meta text-ink-soft">Sending window</p>
              <p className="mt-0.5 text-body font-medium tabular-nums text-foreground">
                {system.sendingWindow}
              </p>
            </div>
            <div className="border-l border-line pl-3">
              <p className="text-meta text-ink-soft">Replies handled</p>
              <p className="mt-0.5 text-body font-medium tabular-nums text-foreground">
                {system.repliesHandled}
                <span className="ml-1 text-meta font-normal text-ink-muted">today</span>
              </p>
            </div>
          </div>

          <div className="mt-4">
            <div className="flex items-center justify-between gap-2">
              <p className="font-mono text-label uppercase tracking-[0.12em] text-ink-muted">
                Human takeover
              </p>
              <span className="text-meta text-ink-muted">
                {takeovers.length === 0
                  ? "None"
                  : `${takeovers.length} active`}
              </span>
            </div>

            {takeovers.length === 0 ? (
              <p className="mt-2 text-caption text-ink-soft">
                No threads need a human right now.
              </p>
            ) : (
              <div className="mt-2 space-y-1.5">
                {takeovers.slice(0, 1).map((takeover) => (
                  <div
                    key={takeover.id}
                    className="flex items-center gap-2.5 rounded-md border border-line bg-paper px-2.5 py-2"
                  >
                    <PersonAvatar
                      initials={takeover.initials}
                      tone="sage"
                      className="size-7 text-[13px]"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-caption font-medium text-foreground">
                        {takeover.name}
                      </p>
                      <p className="mt-0.5 truncate text-meta text-ink-muted">
                        {takeover.company} · With {takeover.owner}
                      </p>
                    </div>
                    <span className="rounded-[3px] bg-sage-soft px-1.5 py-0.5 text-label font-medium text-sage-strong">
                      Live
                    </span>
                  </div>
                ))}
                {takeovers.length > 1 && (
                  <p className="text-meta text-ink-muted">
                    +{takeovers.length - 1} more thread
                    {takeovers.length > 2 ? "s" : ""} in human mode
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="mt-4 border-t border-line pt-4">
            <Button
              variant={isPaused ? "default" : "outline"}
              onClick={() => {
                if (isPaused) {
                  void toggleSending()
                } else {
                  setConfirmOpen(true)
                }
              }}
              disabled={isUpdatingSystem}
              className={cn(
                "h-9 w-full gap-1.5 rounded-lg text-caption font-medium",
                isPaused
                  ? "bg-ink text-primary-foreground hover:bg-ink/90"
                  : "border-line bg-card text-foreground hover:border-[#cfcbc1] hover:bg-accent",
              )}
            >
              {isUpdatingSystem ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              ) : isPaused ? (
                <Play className="size-3.5" strokeWidth={1.9} aria-hidden="true" />
              ) : (
                <Pause className="size-3.5" strokeWidth={1.9} aria-hidden="true" />
              )}
              {isPaused ? "Resume all sending" : "Pause all sending"}
            </Button>
            <p
              aria-live="polite"
              className={cn(
                "mt-2 text-center text-meta leading-relaxed",
                controlError ? "text-destructive" : "text-ink-soft",
              )}
            >
              {controlError ??
                  (isPaused
                    ? "Outbound sending, follow-ups, and automation are paused."
                    : "Pauses outbound sending, follow-ups, and automation.")}
            </p>
          </div>
        </div>
      </Panel>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent size="default">
          <AlertDialogHeader>
            <AlertDialogMedia className="bg-gold-soft text-gold-strong">
              <Pause strokeWidth={1.8} aria-hidden="true" />
            </AlertDialogMedia>
            <AlertDialogTitle>Pause all sending?</AlertDialogTitle>
            <AlertDialogDescription>
              Scout will stop all automated sends immediately. Replies will
              still arrive and drafts will keep waiting for your review.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-9 border-line text-caption">
              Keep sending
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void toggleSending()}
              className="h-9 bg-ink text-caption text-primary-foreground hover:bg-ink/90"
            >
              Pause all sending
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
