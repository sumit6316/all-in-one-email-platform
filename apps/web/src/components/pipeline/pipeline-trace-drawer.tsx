import { useMemo, useState } from "react"
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  CircleDashed,
  Clock3,
  Loader2,
  Radio,
  Send,
  Trash2,
  XCircle,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Textarea } from "@/components/ui/textarea"
import { useDashboard } from "@/hooks/use-dashboard"
import { formatDateTime } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { PipelineTraceEvent } from "@/types/relay"
import { API_MODE } from "@/services/api"

interface PipelineTraceDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

interface Preset {
  id: string
  label: string
  fromEmail: string
  subject: string
  body: string
}

const PRESETS: Preset[] = [
  {
    id: "interested",
    label: "Interested Lead",
    fromEmail: "alex.morgan@brightlane.io",
    subject: "Demo Request",
    body: "Hi, this looks great for our sales team. Can we book a 15-min demo tomorrow?",
  },
  {
    id: "pricing",
    label: "Pricing Question",
    fromEmail: "samira.patel@northshore.com",
    subject: "Enterprise Pricing Inquiry",
    body: "What is your enterprise tier pricing for 50 seats and do you offer annual discounts?",
  },
  {
    id: "angry-legal",
    label: "Angry / Legal Threat",
    fromEmail: "legal.notice@redwoodco.com",
    subject: "Unsubscribe Request",
    body: "Stop emailing me immediately or I will report your domain for GDPR spam violations.",
  },
]

function statusLabel(status: PipelineTraceEvent["status"]) {
  if (status === "success") return "completed"
  return status
}

function statusTone(status: PipelineTraceEvent["status"]) {
  switch (status) {
    case "success":
      return "border-sage/20 bg-sage-soft text-sage-strong"
    case "running":
      return "border-gold/20 bg-gold-soft text-gold-strong"
    case "blocked":
    case "error":
      return "border-clay/20 bg-clay-soft text-clay-strong"
    case "warning":
      return "border-gold/20 bg-gold-soft text-gold-strong"
    default:
      return "border-line bg-muted text-ink-soft"
  }
}

function StatusIcon({ status }: { status: PipelineTraceEvent["status"] }) {
  const cls = "size-4"
  if (status === "success") return <CheckCircle2 className={cls} aria-hidden="true" />
  if (status === "running") return <Loader2 className={cn(cls, "animate-spin")} aria-hidden="true" />
  if (status === "blocked" || status === "warning") return <AlertTriangle className={cls} aria-hidden="true" />
  if (status === "error") return <XCircle className={cls} aria-hidden="true" />
  return <CircleDashed className={cls} aria-hidden="true" />
}

export function PipelineTraceDrawer({ open, onOpenChange }: PipelineTraceDrawerProps) {
  const {
    pipelineEvents,
    pipelineConnectionStatus,
    isSimulatingInbound,
    simulateInbound,
    clearPipelineEvents,
  } = useDashboard()

  const [fromEmail, setFromEmail] = useState(PRESETS[0].fromEmail)
  const [subject, setSubject] = useState(PRESETS[0].subject)
  const [body, setBody] = useState(PRESETS[0].body)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [submitNotice, setSubmitNotice] = useState<string | null>(null)
  const [lastSubmissionSource, setLastSubmissionSource] = useState<"mock" | "backend" | null>(null)

  const hasRunning = isSimulatingInbound || pipelineEvents[pipelineEvents.length - 1]?.status === "running"

  const connectionLabel = useMemo(() => {
    if (isSimulatingInbound && API_MODE === "mock") return "Running a mock simulation"
    if (pipelineConnectionStatus === "connected") return "Connected to backend"
    if (pipelineConnectionStatus === "connecting") return "Connecting to backend"
    if (pipelineConnectionStatus === "disconnected") return "Disconnected"
    if (pipelineConnectionStatus === "mock") return hasRunning ? "Running a mock simulation" : "Idle (mock mode)"
    return "Idle"
  }, [isSimulatingInbound, pipelineConnectionStatus, hasRunning])

  const connectionTone =
    pipelineConnectionStatus === "connected"
      ? "text-sage-strong bg-sage-soft border-sage/20"
      : pipelineConnectionStatus === "connecting" || hasRunning
        ? "text-gold-strong bg-gold-soft border-gold/20"
        : pipelineConnectionStatus === "disconnected"
          ? "text-clay-strong bg-clay-soft border-clay/20"
          : "text-ink-soft bg-muted border-line"

  const applyPreset = (preset: Preset) => {
    setFromEmail(preset.fromEmail)
    setSubject(preset.subject)
    setBody(preset.body)
    setSubmitError(null)
    setSubmitNotice(null)
  }

  const onSubmit = async () => {
    setSubmitError(null)
    setSubmitNotice(null)

    const payload = {
      fromEmail: fromEmail.trim(),
      subject: subject.trim(),
      body: body.trim(),
    }
    if (!payload.fromEmail || !payload.subject || !payload.body) {
      setSubmitError("From email, subject, and body are required.")
      return
    }

    try {
      const result = await simulateInbound(payload)
      setLastSubmissionSource(result.source)
      if (result.source === "mock") {
        setSubmitNotice("Mock simulation started. Pipeline steps and shared conversation/alert state update locally (no real email received or sent).")
      } else {
        setSubmitNotice("Inbound reply submitted to backend webhook. Waiting for real PIPELINE_TRACE events from SSE. No backend steps are fabricated.")
      }
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "Could not simulate inbound reply.")
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-[96vw] gap-0 overflow-hidden p-0 sm:max-w-[760px]">
        <SheetHeader className="border-b border-line px-5 py-4 pr-12">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-mono text-label uppercase tracking-[0.12em] text-ink-muted">Developer / demo tool</p>
              <SheetTitle className="mt-1 text-[20px] font-semibold tracking-[-0.02em] text-foreground">
                Live Agent Trace / Simulator
              </SheetTitle>
              <SheetDescription className="mt-1 text-caption text-ink-soft">
                Inspect pipeline processing and simulate inbound replies. Mock events are clearly labeled and never shown as real backend activity.
              </SheetDescription>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className={cn("inline-flex items-center gap-1.5 rounded-[5px] border px-2 py-1 text-label font-medium", connectionTone)}>
              <Radio className="size-3.5" aria-hidden="true" />
              {connectionLabel}
            </span>
            <span className="inline-flex items-center rounded-[5px] border border-line bg-paper px-2 py-1 text-label text-ink-soft">
              Mode: {API_MODE}
            </span>
            {lastSubmissionSource ? (
              <span className="inline-flex items-center rounded-[5px] border border-line bg-paper px-2 py-1 text-label text-ink-soft">
                Last submission: {lastSubmissionSource}
              </span>
            ) : null}
          </div>
        </SheetHeader>

        <div className="grid min-h-0 flex-1 overflow-y-auto lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
          <section className="min-w-0 border-b border-line lg:border-b-0 lg:border-r">
            <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
              <div>
                <h3 className="text-body font-medium text-foreground">Backend Pipeline Trace — Under the Hood</h3>
                <p className="mt-0.5 text-meta text-ink-muted">Chronological PIPELINE_TRACE events (shared app state).</p>
              </div>
              <Button variant="outline" size="sm" onClick={clearPipelineEvents} className="h-8 gap-1.5 border-line bg-card text-label">
                <Trash2 className="size-3.5" aria-hidden="true" />
                Clear Trace
              </Button>
            </div>

            <div className="max-h-[calc(100svh-180px)] overflow-y-auto px-5 py-4">
              {pipelineEvents.length === 0 ? (
                <div className="rounded-[10px] border border-dashed border-line bg-paper px-4 py-8 text-center">
                  <div className="mx-auto mb-3 flex size-9 items-center justify-center rounded-[8px] bg-muted text-ink-soft">
                    <Activity className="size-4" aria-hidden="true" />
                  </div>
                  <p className="text-body font-medium text-foreground">No pipeline events yet</p>
                  <p className="mx-auto mt-1 max-w-sm text-caption leading-relaxed text-ink-soft">
                    Simulate an inbound reply in mock mode, or connect to a backend that emits PIPELINE_TRACE events.
                  </p>
                  {pipelineConnectionStatus === "disconnected" ? (
                    <p className="mt-3 text-meta text-clay-strong">Backend SSE is disconnected. Events will appear when the connection recovers.</p>
                  ) : null}
                </div>
              ) : (
                <ol className="space-y-3">
                  {pipelineEvents.map((event, index) => (
                    <li key={event.id} className="relative pl-7">
                      {index < pipelineEvents.length - 1 ? <span className="absolute top-6 left-[9px] h-[calc(100%-8px)] w-px bg-line" aria-hidden="true" /> : null}
                      <span className={cn("absolute top-0.5 left-0 flex size-[18px] items-center justify-center rounded-full border bg-card", statusTone(event.status))}>
                        <StatusIcon status={event.status} />
                      </span>
                      <div className="rounded-[8px] border border-line bg-card px-3 py-2.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="text-caption font-medium text-foreground">{event.label}</p>
                              <span className={cn("inline-flex rounded-[4px] border px-1.5 py-0.5 text-label font-medium", statusTone(event.status))}>
                                {statusLabel(event.status)}
                              </span>
                              <span className={cn("inline-flex rounded-[4px] px-1.5 py-0.5 text-label font-medium", event.source === "mock" ? "bg-muted text-ink-soft" : "bg-sage-soft text-sage-strong")}>
                                {event.source}
                              </span>
                            </div>
                            <p className="mt-1 font-mono text-meta text-ink-muted">{event.step}</p>
                          </div>
                          <span className="inline-flex items-center gap-1 font-mono text-meta text-ink-muted">
                            <Clock3 className="size-3" aria-hidden="true" />
                            {formatDateTime(event.occurredAt)}
                          </span>
                        </div>
                        {event.message ? <p className="mt-2 text-caption leading-relaxed text-ink-soft">{event.message}</p> : null}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </section>

          <section className="min-w-0">
            <div className="border-b border-line px-5 py-3">
              <h3 className="text-body font-medium text-foreground">Simulate Inbound Reply</h3>
              <p className="mt-0.5 text-meta text-ink-muted">Creates/updates a shared conversation and emits pipeline trace events.</p>
            </div>

            <div className="space-y-4 px-5 py-4">
              <div>
                <p className="text-meta font-medium text-ink-muted">Presets</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {PRESETS.map((preset) => (
                    <Button key={preset.id} type="button" variant="outline" size="sm" className="h-8 border-line bg-card text-label" onClick={() => applyPreset(preset)}>
                      {preset.label}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <label htmlFor="sim-from" className="mb-1 block text-meta font-medium text-ink-muted">From email</label>
                  <Input id="sim-from" value={fromEmail} onChange={(e) => setFromEmail(e.target.value)} placeholder="lead@example.com" className="border-line bg-paper" />
                </div>
                <div>
                  <label htmlFor="sim-subject" className="mb-1 block text-meta font-medium text-ink-muted">Subject</label>
                  <Input id="sim-subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" className="border-line bg-paper" />
                </div>
                <div>
                  <label htmlFor="sim-body" className="mb-1 block text-meta font-medium text-ink-muted">Body</label>
                  <Textarea id="sim-body" value={body} onChange={(e) => setBody(e.target.value)} placeholder="Reply body" className="min-h-[160px] border-line bg-paper text-body leading-[1.65]" />
                </div>
              </div>

              <div className="rounded-[8px] border border-line bg-paper px-3 py-2.5 text-meta leading-relaxed text-ink-soft">
                {API_MODE === "mock" ? (
                  <p><span className="font-medium text-foreground">Mock mode:</span> submitting will emit a timed local PIPELINE_TRACE sequence and update the shared conversation/alert state. No real email is received or sent.</p>
                ) : (
                  <p><span className="font-medium text-foreground">Backend mode:</span> submitting posts to <span className="font-mono">/api/webhooks/email-inbound</span> and waits for real SSE events. The UI will not fabricate backend processing steps.</p>
                )}
              </div>

              {submitError ? <p className="rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-caption text-destructive">{submitError}</p> : null}
              {submitNotice ? <p className="rounded-md border border-sage/20 bg-sage-soft/50 px-3 py-2 text-caption text-sage-strong">{submitNotice}</p> : null}

              {API_MODE === "backend" && lastSubmissionSource === "backend" && pipelineConnectionStatus !== "connected" ? (
                <p className="rounded-md border border-gold/20 bg-gold-soft/50 px-3 py-2 text-caption text-gold-strong">
                  Backend SSE is not connected. The webhook may be accepted, but live trace events cannot be shown until the SSE connection is available. No fake steps will be displayed.
                </p>
              ) : null}

              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={() => void onSubmit()} disabled={isSimulatingInbound} className="h-9 gap-1.5 bg-ink text-caption text-primary-foreground hover:bg-ink/90">
                  {isSimulatingInbound ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Send className="size-4" aria-hidden="true" />}
                  {isSimulatingInbound ? "Simulating..." : "Simulate Inbound Reply"}
                </Button>
                <Badge variant="outline" className="border-line bg-paper text-ink-soft">
                  {API_MODE === "mock" ? "Mock simulation" : "Real backend request"}
                </Badge>
              </div>

              <p className="text-meta text-ink-muted">
                After a mock simulation, open Conversations/Priority Alerts to see the created or updated thread immediately.
              </p>
            </div>
          </section>
        </div>
      </SheetContent>
    </Sheet>
  )
}
