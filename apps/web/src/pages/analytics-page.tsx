import { useCallback, useEffect, useMemo, useState } from "react"
import { ArrowUpDown, ScrollText, Search } from "lucide-react"
import { EmptyState } from "@/components/common/empty-state"
import { Input } from "@/components/ui/input"
import { useDashboard } from "@/hooks/use-dashboard"
import { formatDateTime } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { AuditOutcome } from "@/types/relay"
import { API_MODE, getMetrics } from "@/services/api"
import type { AnalyticsMetricsResponse } from "@/types/relay"

const OUTCOME_OPTIONS: Array<{ value: "all" | AuditOutcome; label: string }> = [
  { value: "all", label: "All" },
  { value: "Held for Approval", label: "Held for Approval" },
  { value: "Blocked", label: "Blocked" },
  { value: "Taken Over", label: "Taken Over" },
  { value: "Dismissed", label: "Dismissed" },
  { value: "Sent", label: "Sent" },
  { value: "Updated", label: "Updated" },
]

function outcomeTone(outcome: AuditOutcome) {
  switch (outcome) {
    case "Sent": return "border-sage/20 bg-sage-soft text-sage-strong"
    case "Held for Approval": return "border-gold/20 bg-gold-soft text-gold-strong"
    case "Blocked": return "border-clay/20 bg-clay-soft text-clay-strong"
    case "Taken Over": return "border-gold/20 bg-gold-soft text-gold-strong"
    case "Dismissed": return "border-line bg-muted text-ink-soft"
    case "Updated": return "border-line bg-paper text-ink-soft"
  }
}

export function AnalyticsPage() {
  const { leads, conversations, pendingAlertCount, auditLogs, loadState, errorMessage, retry } = useDashboard()
  const [query, setQuery] = useState("")
  const [outcomeFilter, setOutcomeFilter] = useState<"all" | AuditOutcome>("all")
  const [sortDir, setSortDir] = useState<"desc" | "asc">("desc")
  const [apiMetrics, setApiMetrics] = useState<AnalyticsMetricsResponse | null>(null)
  const [metricsLoading, setMetricsLoading] = useState(API_MODE === "backend")
  const [metricsError, setMetricsError] = useState<string | null>(null)

  const loadMetrics = useCallback(() => {
    if (API_MODE !== "backend") return
    setMetricsLoading(true)
    setMetricsError(null)
    void getMetrics()
      .then(setApiMetrics)
      .catch((error: unknown) => {
        setMetricsError(error instanceof Error ? error.message : "Could not load analytics metrics.")
      })
      .finally(() => setMetricsLoading(false))
  }, [])

  useEffect(() => {
    if (API_MODE !== "backend") return
    let active = true
    void getMetrics()
      .then((result) => {
        if (active) setApiMetrics(result)
      })
      .catch((error: unknown) => {
        if (active) {
          setMetricsError(error instanceof Error ? error.message : "Could not load analytics metrics.")
        }
      })
      .finally(() => {
        if (active) setMetricsLoading(false)
      })
    return () => { active = false }
  }, [])

  const metrics = useMemo(() => {
    const emailsSent = conversations.reduce((n, c) => n + c.messages.filter((m) => m.direction === "outbound" && m.status === "sent").length, 0)
    const repliesReceived = conversations.reduce((n, c) => n + c.messages.filter((m) => m.direction === "inbound").length, 0)
    const blockedActions = auditLogs.filter((l) => l.outcome === "Blocked").length
    const localMetrics = [
      { label: "Total leads", value: leads.length },
      { label: "Emails sent", value: emailsSent },
      { label: "Replies received", value: repliesReceived },
      { label: "Pending approvals", value: pendingAlertCount },
      { label: "Blocked actions", value: blockedActions },
    ]
    if (API_MODE !== "backend" || !apiMetrics) return localMetrics
    return [
      { label: "Total leads", value: apiMetrics.metrics.totalLeads },
      { label: "Outbound submitted", value: apiMetrics.metrics.outboundMessagesSubmitted },
      { label: "Inbound replies", value: apiMetrics.metrics.inboundReplies },
      { label: "Interested leads", value: apiMetrics.metrics.interestedLeads },
      { label: "Pending approvals", value: apiMetrics.metrics.pendingApprovals },
      { label: "Blocked actions", value: apiMetrics.metrics.blockedActions },
    ]
  }, [leads.length, conversations, pendingAlertCount, auditLogs, apiMetrics])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const items = auditLogs.filter((log) => {
      if (outcomeFilter !== "all" && log.outcome !== outcomeFilter) return false
      if (!q) return true
      return [log.leadName ?? "", log.leadEmail ?? "", log.event, log.classification ?? "", log.ruleApplied ?? "", log.outcome, log.details ?? ""].some((v) => v.toLowerCase().includes(q))
    })
    return [...items].sort((a, b) => {
      const diff = new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
      return sortDir === "asc" ? diff : -diff
    })
  }, [auditLogs, query, outcomeFilter, sortDir])

  if (loadState === "loading") return <div className="text-body text-ink-soft">Loading activity logs…</div>
  if (loadState === "error") return <div className="rounded-[10px] border border-line bg-card p-6"><p className="text-body font-medium">Could not load analytics</p><p className="mt-1 text-caption text-ink-soft">{errorMessage}</p><button type="button" className="mt-4 text-caption font-medium text-foreground underline" onClick={retry}>Try again</button></div>

  return (
    <div className="space-y-5">
      <div>
        <p className="font-mono text-label uppercase tracking-[0.12em] text-ink-muted">Workspace module</p>
        <h2 className="mt-2 text-[28px] leading-[1.12] font-medium tracking-[-0.035em] text-foreground sm:text-[31px]">Analytics & Activity Logs</h2>
        <p className="mt-2 max-w-2xl text-body leading-relaxed text-ink-soft">
          {API_MODE === "backend"
            ? "Operational metrics and an audit trail from the active tenant."
            : "Preview-only metrics use local demo data and are not connected to a backend."}
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        {API_MODE === "backend" && metricsLoading ? (
          <div className="col-span-full rounded-[10px] border border-line bg-card px-4 py-4 text-caption text-ink-soft" role="status">Loading tenant analytics…</div>
        ) : metricsError ? (
          <div className="col-span-full rounded-[10px] border border-line bg-card px-4 py-4" role="alert">
            <p className="text-caption text-clay-strong">{metricsError}</p>
            <button type="button" className="mt-2 text-caption font-medium text-foreground underline" onClick={loadMetrics}>Retry metrics</button>
          </div>
        ) : metrics.map((metric) => (
          <div key={metric.label} className="rounded-[10px] border border-line bg-card px-4 py-4">
            <p className="font-mono text-label uppercase tracking-[0.1em] text-ink-muted">{metric.label}</p>
            <p className="mt-2 text-[28px] font-medium tracking-[-0.03em] text-foreground">{metric.value}</p>
          </div>
        ))}
      </div>

      <div className="overflow-hidden rounded-[10px] border border-line bg-card">
        <div className="flex flex-col gap-3 border-b border-line px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-[18px] font-semibold tracking-[-0.01em] text-foreground">Audit trail</h3>
            <p className="mt-1 text-caption text-ink-soft">
              {API_MODE === "backend"
                ? "Recorded actions for the active tenant."
                : "Mock actions are held in memory for this preview; no backend audit log is available."}
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search logs..." className="border-line bg-paper pl-9 sm:w-[240px]" aria-label="Search audit logs" />
            </div>
            <select value={outcomeFilter} onChange={(e) => setOutcomeFilter(e.target.value as "all" | AuditOutcome)} className="h-9 rounded-md border border-line bg-paper px-3 text-caption text-foreground" aria-label="Filter by outcome">
              {OUTCOME_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full text-left">
            <thead className="border-b border-line bg-paper/70 text-meta text-ink-muted">
              <tr>
                <th className="px-4 py-3 font-medium">
                  <button type="button" className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => setSortDir((d) => d === "asc" ? "desc" : "asc")}>
                    Timestamp <ArrowUpDown className="size-3.5" aria-hidden="true" />
                  </button>
                </th>
                <th className="px-4 py-3 font-medium">Lead</th>
                <th className="px-4 py-3 font-medium">Event / classification</th>
                <th className="px-4 py-3 font-medium">Confidence</th>
                <th className="px-4 py-3 font-medium">Rule applied</th>
                <th className="px-4 py-3 font-medium">Outcome</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-10"><EmptyState icon={ScrollText} title={auditLogs.length === 0 ? "No audit events yet" : "No logs match"} description={auditLogs.length === 0 ? "Actions you perform (imports, simulations, approvals, rule changes, pause/resume) will appear here." : "Try a different search or filter."} /></td></tr>
              ) : filtered.map((log) => (
                <tr key={log.id} className="border-b border-line align-top last:border-b-0 hover:bg-accent/20">
                  <td className="px-4 py-3 font-mono text-meta text-ink-muted whitespace-nowrap">{formatDateTime(log.timestamp)}</td>
                  <td className="px-4 py-3 text-caption text-foreground">
                    <div>{log.leadName ?? "—"}</div>
                    {log.leadEmail ? <div className="mt-0.5 text-meta text-ink-muted">{log.leadEmail}</div> : null}
                  </td>
                  <td className="px-4 py-3 text-caption text-ink-soft">
                    <div className="text-foreground">{log.event}</div>
                    <div className="mt-0.5 text-meta text-ink-muted">{log.classification ?? "—"}{log.details ? ` · ${log.details}` : ""}</div>
                  </td>
                  <td className="px-4 py-3 font-mono text-meta text-ink-muted">{typeof log.confidence === "number" ? `${Math.round(log.confidence * 100)}%` : "—"}</td>
                  <td className="px-4 py-3 text-caption text-ink-soft">{log.ruleApplied ?? "—"}</td>
                  <td className="px-4 py-3"><span className={cn("inline-flex rounded-[4px] border px-1.5 py-0.5 text-label font-medium", outcomeTone(log.outcome))}>{log.outcome}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
