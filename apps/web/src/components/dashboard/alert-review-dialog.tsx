import { useState } from "react"
import { CheckCircle2, Hand, Loader2, X } from "lucide-react"
import { AlertKindBadge } from "@/components/dashboard/alert-kind-badge"
import { PersonAvatar } from "@/components/common/person-avatar"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import { useDashboard } from "@/hooks/use-dashboard"
import { formatRelative, formatTime } from "@/lib/format"
import { API_MODE } from "@/services/api"
import type { AlertAction, PriorityAlert } from "@/types/dashboard"

interface AlertReviewDialogProps {
  alert: PriorityAlert | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function AlertReviewDialog({
  alert,
  open,
  onOpenChange,
}: AlertReviewDialogProps) {
  if (!alert) return null

  return (
    <AlertReviewSession
      key={`${alert.id}-${open ? "open" : "closed"}`}
      alert={alert}
      open={open}
      onOpenChange={onOpenChange}
    />
  )
}

interface AlertReviewSessionProps {
  alert: PriorityAlert
  open: boolean
  onOpenChange: (open: boolean) => void
}

function AlertReviewSession({
  alert,
  open,
  onOpenChange,
}: AlertReviewSessionProps) {
  const { resolveAlert } = useDashboard()
  const [draft, setDraft] = useState(alert.draftReply)
  const [pendingAction, setPendingAction] = useState<AlertAction | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const isBusy = pendingAction !== null

  const runAction = async (action: AlertAction) => {
    setPendingAction(action)
    setActionError(null)

    try {
      await resolveAlert(alert.id, action, draft)
      onOpenChange(false)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "This action could not be completed.")
    } finally {
      setPendingAction(null)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!isBusy) onOpenChange(nextOpen)
      }}
    >
      <DialogContent
        showCloseButton={false}
        aria-busy={isBusy}
        className="flex max-h-[92dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-[600px]"
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-3">
          <div className="flex items-center gap-2.5">
            <AlertKindBadge kind={alert.kind} />
            <span className="font-mono text-meta text-ink-muted">
              {formatRelative(alert.receivedAt)}
              <span className="mx-1 text-line">·</span>
              {formatTime(alert.receivedAt)}
            </span>
          </div>
          <DialogClose asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="-mr-1.5 text-ink-soft hover:bg-accent hover:text-foreground"
              disabled={isBusy}
              aria-label="Close alert"
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </DialogClose>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <DialogHeader className="flex flex-row items-start gap-3 px-5 py-4">
            <PersonAvatar
              initials={alert.person.initials}
              size="md"
              tone={
                alert.kind === "interested"
                  ? "sage"
                  : alert.kind === "meeting"
                    ? "clay"
                    : alert.kind === "approval"
                      ? "gold"
                      : "neutral"
              }
            />
            <div className="min-w-0">
              <DialogTitle className="text-[20px] font-semibold tracking-[-0.02em]">
                {alert.person.name}
              </DialogTitle>
              <DialogDescription className="mt-0.5 truncate text-caption text-ink-soft">
                {alert.person.role} · {alert.person.company}
                <span className="mx-1 text-line">·</span>
                {alert.email}
              </DialogDescription>
            </div>
          </DialogHeader>

          <div className="space-y-5 px-5 pb-5">
            <section aria-labelledby="incoming-email-heading">
              <div className="flex items-baseline justify-between gap-3">
                <h3
                  id="incoming-email-heading"
                  className="font-mono text-label uppercase tracking-[0.12em] text-ink-muted"
                >
                  Incoming email
                </h3>
                <span className="font-mono text-meta text-ink-muted">
                  {formatTime(alert.receivedAt)}
                </span>
              </div>
              <p className="mt-2 text-body-lg font-medium text-foreground">
                {alert.subject}
              </p>
              <div className="mt-2 border-l-2 border-line pl-3">
                <p className="text-body leading-[1.65] whitespace-pre-line text-foreground">
                  {alert.message}
                </p>
              </div>
            </section>

            <section aria-labelledby="draft-reply-heading">
              <div className="flex items-center justify-between gap-3">
                <h3
                  id="draft-reply-heading"
                  className="font-mono text-label uppercase tracking-[0.12em] text-ink-muted"
                >
                  Scout&apos;s draft
                </h3>
                <span className="rounded-[4px] bg-muted px-1.5 py-0.5 text-label font-medium text-ink-soft">
                  {API_MODE === "backend" ? "Read only" : "Editable"}
                </span>
              </div>
              <label htmlFor="alert-draft-reply" className="sr-only">
                Draft reply to {alert.person.name}
              </label>
              <Textarea
                id="alert-draft-reply"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                disabled={isBusy || API_MODE === "backend"}
                className="mt-2 min-h-[150px] resize-none border-line bg-paper text-body leading-[1.65] focus-visible:border-clay/50 focus-visible:ring-clay/15"
              />
            </section>

            {actionError && (
              <p
                role="alert"
                className="rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-caption text-destructive"
              >
                {actionError}
              </p>
            )}
          </div>
        </div>

        <div className="shrink-0 border-t border-line bg-paper/60 px-5 py-3.5">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-meta leading-relaxed text-ink-muted">
              {API_MODE === "backend"
                ? "Approval is unavailable until an immutable draft and approval record are linked to this alert."
                : "Approval records the reviewed draft only; it does not send an email."}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="ghost"
                onClick={() => void runAction("dismiss")}
                disabled={isBusy}
                className="h-9 px-2.5 text-caption text-ink-soft hover:bg-accent hover:text-foreground"
              >
                {pendingAction === "dismiss" && (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                )}
                Dismiss
              </Button>
              <Button
                variant="outline"
                onClick={() => void runAction("take-over")}
                disabled={isBusy}
                className="h-9 gap-1.5 border-line bg-card px-3 text-caption hover:bg-accent"
              >
                {pendingAction === "take-over" ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Hand className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
                )}
                Take over
              </Button>
              <Button
                onClick={() => void runAction("approve")}
                disabled={isBusy || API_MODE === "backend"}
                className="h-9 gap-1.5 bg-ink px-3 text-caption text-primary-foreground hover:bg-ink/90"
              >
                {pendingAction === "approve" ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="size-3.5" strokeWidth={1.9} aria-hidden="true" />
                )}
                Approve draft
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
