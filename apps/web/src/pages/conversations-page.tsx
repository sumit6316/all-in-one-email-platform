import { useEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Edit3,
  Inbox,
  Loader2,
  PauseCircle,
  Send,
  ShieldAlert,
  UserRound,
  XCircle,
} from "lucide-react"
import { EmptyState } from "@/components/common/empty-state"
import { Panel } from "@/components/common/panel"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { useDashboard } from "@/hooks/use-dashboard"
import { formatRelative, formatTime } from "@/lib/format"
import { cn } from "@/lib/utils"
import {
  API_MODE,
  getConversationAnalyses,
  getConversationApprovals,
  getConversationMessages,
  getLastWorkflowFailure,
  retryEmailWorkflow,
  sendApprovedReply,
  updateReplyApproval,
  type EmailAnalysis,
  type ReplyApproval,
  type WorkflowFailure,
} from "@/services/api"
import type { Conversation, EmailMessage } from "@/types/relay"

type FilterId = "all" | "needs_review" | "urgent" | "taken_over"

interface ConversationsPageProps {
  initialFilter?: FilterId
}

const filters: Array<{ id: FilterId; label: string }> = [
  { id: "all", label: "All" },
  { id: "needs_review", label: "Needs Review" },
  { id: "urgent", label: "Urgent" },
  { id: "taken_over", label: "Taken Over" },
]

function intentLabel(intent: Conversation["intent"]) {
  return intent.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
}

function intentTone(intent: Conversation["intent"]) {
  if (intent === "angry_legal") return "bg-clay-soft text-clay-strong border-clay/20"
  if (intent === "interested") return "bg-sage-soft text-sage-strong border-sage/20"
  if (intent === "pricing_question" || intent === "faq") return "bg-gold-soft text-gold-strong border-gold/20"
  return "bg-muted text-ink-soft border-line"
}

function priorityRank(conversation: Conversation) {
  const urgent = conversation.urgency === "urgent" || conversation.intent === "angry_legal" ? 0 : 1
  const intent =
    conversation.intent === "angry_legal"
      ? 0
      : conversation.intent === "interested"
        ? 1
        : conversation.intent === "pricing_question"
          ? 2
          : 3
  return [urgent, intent, -new Date(conversation.updatedAt).getTime()] as const
}

function sortConversations(items: Conversation[]) {
  return [...items].sort((a, b) => {
    const aa = priorityRank(a)
    const bb = priorityRank(b)
    for (let i = 0; i < aa.length; i++) {
      if (aa[i] !== bb[i]) return (aa[i] as number) - (bb[i] as number)
    }
    return 0
  })
}

function matchesFilter(conversation: Conversation, filter: FilterId) {
  if (filter === "all") return true
  if (filter === "needs_review") return conversation.reviewStatus === "needs_review"
  if (filter === "urgent") return conversation.urgency === "urgent" || conversation.intent === "angry_legal"
  if (filter === "taken_over") return conversation.humanTakeover || conversation.reviewStatus === "taken_over"
  return true
}

export function ConversationsPage({ initialFilter = "all" }: ConversationsPageProps) {
  const { conversations, relayAlerts, isRefreshing, refresh, submitConversationAction, resolvingAlertId, loadState, errorMessage, retry } = useDashboard()
  const [filter, setFilter] = useState<FilterId>(initialFilter)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState("")
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionNotice, setActionNotice] = useState<string | null>(null)
  const [workflowData, setWorkflowData] = useState<{
    conversationId: string
    revision: number
    messages: EmailMessage[] | null
    approvals: ReplyApproval[]
    analyses: EmailAnalysis[]
    error: string | null
  } | null>(null)
  const [failureData, setFailureData] = useState<{
    messageId: string
    revision: number
    failure: WorkflowFailure | null
    error: string | null
  } | null>(null)
  const [workflowBusy, setWorkflowBusy] = useState(false)
  const [workflowRevision, setWorkflowRevision] = useState(0)
  const lastSelectedId = useRef<string | null>(null)

  const sorted = useMemo(() => sortConversations(conversations), [conversations])
  const filtered = useMemo(() => sorted.filter((c) => matchesFilter(c, filter)), [sorted, filter])
  const selected = useMemo(() => {
    if (filtered.length === 0) return null
    const found = filtered.find((c) => c.id === selectedId) ?? sorted.find((c) => c.id === selectedId)
    return found ?? filtered[0]
  }, [filtered, sorted, selectedId])

  useEffect(() => {
    if (!selected) return
    if (lastSelectedId.current !== selected.id) {
      lastSelectedId.current = selected.id
      setDraft(selected.suggestedReply)
      setActionError(null)
      setActionNotice(null)
    } else {
      // Same conversation updated (e.g. after action) - keep draft in sync only if it still matches old server draft.
      setDraft((prev) => (prev.trim() ? prev : selected.suggestedReply))
    }
  }, [selected])

  useEffect(() => {
    if (API_MODE !== "backend" || !selected?.id) return
    let active = true
    const conversationId = selected.id
    void Promise.allSettled([
      getConversationMessages(conversationId),
      getConversationApprovals(conversationId),
      getConversationAnalyses(conversationId),
    ]).then(([messages, pending, intelligence]) => {
      if (!active) return
      if (pending.status === "fulfilled") {
        const approval = pending.value.find((item) => item.status === "pending") ?? pending.value[0]
        setDraft(approval?.draft.bodyText ?? "")
      }
      const failures = [messages, pending, intelligence]
        .filter((item) => item.status === "rejected")
        .map((item) => item.reason instanceof Error ? item.reason.message : "Request failed.")
      setWorkflowData({
        conversationId,
        revision: workflowRevision,
        messages: messages.status === "fulfilled" ? messages.value : null,
        approvals: pending.status === "fulfilled" ? pending.value : [],
        analyses: intelligence.status === "fulfilled" ? intelligence.value : [],
        error: failures.length ? `Some workflow details could not be loaded: ${failures.join(" ")}` : null,
      })
    })
    return () => { active = false }
  }, [selected?.id, selected?.updatedAt, workflowRevision])

  const selectedAlert = selected ? relayAlerts.find((alert) => alert.conversationId === selected.id) : undefined
  const actionAlertId = selectedAlert?.id ?? (API_MODE === "mock" && selected ? `alert-${selected.id}` : null)
  const isBusy = resolvingAlertId === actionAlertId
  const draftChanged = selected ? draft.trim() !== selected.suggestedReply.trim() : false
  const canReviewDraft = Boolean(
    selected && actionAlertId && API_MODE === "mock" && draft.trim() && !isBusy &&
    !selected.humanTakeover && selected.reviewStatus === "needs_review",
  )
  const currentWorkflow = workflowData && workflowData.conversationId === selected?.id && workflowData.revision === workflowRevision
    ? workflowData : null
  const workflowLoading = API_MODE === "backend" && !currentWorkflow
  const threadMessages = currentWorkflow?.messages ?? null
  const approvals = currentWorkflow?.approvals ?? []
  const analyses = currentWorkflow?.analyses ?? []
  const currentApproval = approvals.find((item) => item.status === "pending") ?? approvals[0]
  const latestInbound = threadMessages?.filter((message) => message.direction === "inbound")
    .sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt))[0]
  const latestAnalysis = analyses.find((analysis) => analysis.emailMessageId === latestInbound?.id)

  useEffect(() => {
    if (API_MODE !== "backend" || !latestInbound?.id) return
    let active = true
    const messageId = latestInbound.id
    void getLastWorkflowFailure(messageId)
      .then((failure) => { if (active) setFailureData({ messageId, revision: workflowRevision, failure, error: null }) })
      .catch((error: unknown) => {
        if (active) setFailureData({
          messageId,
          revision: workflowRevision,
          failure: null,
          error: error instanceof Error ? error.message : "Could not load workflow failures.",
        })
      })
    return () => { active = false }
  }, [latestInbound?.id, workflowRevision])
  const currentFailure = failureData && failureData.messageId === latestInbound?.id && failureData.revision === workflowRevision
    ? failureData : null
  const lastFailure = currentFailure?.failure

  const runWorkflowAction = async (action: "approve" | "dismiss" | "edit" | "send" | "retry" | "reconcile" | "retry-ai") => {
    setWorkflowBusy(true)
    setActionError(null)
    setActionNotice(null)
    try {
      if (action === "retry-ai") {
        if (!latestInbound) throw new Error("No inbound email is available to retry.")
        await retryEmailWorkflow(latestInbound.id)
        setActionNotice("AI processing scheduled. Refresh to check the result.")
      } else {
        if (!currentApproval) throw new Error("No approval is available.")
        if (action === "edit") {
          await updateReplyApproval(currentApproval.id, "request-changes", {
            subject: currentApproval.draft.subject,
            bodyText: draft,
          })
          setActionNotice("Edited draft saved as a new version for approval.")
        } else if (action === "approve" || action === "dismiss") {
          await updateReplyApproval(currentApproval.id, action)
          setActionNotice(action === "approve" ? "Draft approved. It has not been sent." : "Draft rejected. No email was sent.")
        } else {
          await sendApprovedReply(currentApproval.outboundMessageId, action)
          setActionNotice(action === "reconcile" ? "Reconciliation checked. See the sending status below." : "Gmail accepted the reply.")
        }
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Workflow action failed.")
    } finally {
      setWorkflowBusy(false)
      setWorkflowRevision((value) => value + 1)
      refresh()
    }
  }

  const runAction = async (action: "approve" | "edit" | "dismiss" | "takeover") => {
    if (!selected) return
    setActionError(null)
    setActionNotice(null)

    if (!actionAlertId) {
      setActionError("No actionable alert is available for this conversation.")
      return
    }
    if (API_MODE === "backend" && (action === "approve" || action === "edit")) {
      setActionError("Approval and editing are unavailable until this alert is linked to an immutable draft and approval record.")
      return
    }
    if ((action === "approve" || action === "edit") && selected.humanTakeover) {
      setActionError("This conversation is in human takeover. Draft approval is disabled until handled outside AI automation.")
      return
    }
    if (action === "edit" && !draftChanged) {
      setActionError("Edit the suggested reply before saving the edited draft.")
      return
    }
    if ((action === "approve" || action === "edit") && !draft.trim()) {
      setActionError("Reply cannot be empty.")
      return
    }

    try {
      const result = await submitConversationAction(actionAlertId, {
        action,
        finalReply: action === "dismiss" || action === "takeover" ? undefined : draft,
      })
      if (result.source === "mock") {
        setActionNotice(
          action === "takeover"
            ? "Human takeover saved (mock mode). AI replies are disabled for this thread."
            : action === "dismiss"
              ? "Alert dismissed (mock mode)."
                : "Draft approval recorded (mock mode). No email was sent.",
        )
      } else {
        setActionNotice("Action completed.")
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Action failed.")
    }
  }

  if (loadState === "loading") {
    return <div className="text-body text-ink-soft">Loading conversations…</div>
  }

  if (loadState === "error") {
    return (
      <div className="rounded-[10px] border border-line bg-card p-6">
        <p className="text-body font-medium text-foreground">Could not load conversations</p>
        <p className="mt-1 text-caption text-ink-soft">{errorMessage}</p>
        <Button className="mt-4" onClick={retry}>Try again</Button>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-label uppercase tracking-[0.12em] text-ink-muted">Workspace module</p>
          <h2 className="mt-2 text-[28px] leading-[1.12] font-medium tracking-[-0.035em] text-foreground sm:text-[31px]">
            {initialFilter === "needs_review" ? "Priority Alerts" : "Conversations"}
          </h2>
          <p className="mt-2 max-w-2xl text-body leading-relaxed text-ink-soft">
            Review inbound replies, inspect AI intent, and take safe human action before anything is sent.
          </p>
        </div>
        <Button variant="outline" onClick={refresh} disabled={isRefreshing} className="h-9 border-line bg-card text-caption">
          {isRefreshing ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
          Refresh
        </Button>
      </div>

      <div className="grid gap-5 xl:grid-cols-[380px_minmax(0,1fr)]">
        <Panel
          title="Priority queue"
          count={filtered.length}
          headerAddon={
            <div className="flex flex-wrap gap-1">
              {filters.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFilter(item.id)}
                  className={cn(
                    "h-7 rounded-[5px] px-2.5 text-label font-medium transition-colors",
                    filter === item.id ? "bg-ink text-primary-foreground" : "text-ink-soft hover:bg-accent hover:text-foreground",
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
          }
          className="min-w-0"
        >
          {filtered.length === 0 ? (
            <EmptyState icon={Inbox} title="No conversations in this view" description="Try another filter or wait for new inbound replies." />
          ) : (
            <ul className="max-h-[72vh] overflow-y-auto">
              {filtered.map((conversation) => {
                const last = conversation.messages[conversation.messages.length - 1]
                const active = selected?.id === conversation.id
                return (
                  <li key={conversation.id} className="border-b border-line last:border-b-0">
                    <button
                      type="button"
                      onClick={() => setSelectedId(conversation.id)}
                      className={cn(
                        "w-full px-4 py-3.5 text-left transition-colors hover:bg-accent/35 sm:px-5",
                        active && "bg-accent/45",
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="truncate text-body font-medium text-foreground">{conversation.leadName}</p>
                            {conversation.urgency === "urgent" || conversation.intent === "angry_legal" ? (
                              <span className="inline-flex items-center gap-1 rounded-[4px] bg-clay-soft px-1.5 py-0.5 text-label font-medium text-clay-strong">
                                <ShieldAlert className="size-3" aria-hidden="true" /> Urgent
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 truncate text-caption text-ink-soft">{conversation.subject}</p>
                        </div>
                        <span className="shrink-0 font-mono text-meta text-ink-muted">{formatRelative(conversation.updatedAt)}</span>
                      </div>
                      <p className="mt-2 line-clamp-2 text-caption leading-relaxed text-ink-soft">{last?.body}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <span className={cn("inline-flex rounded-[4px] border px-1.5 py-0.5 text-label font-medium", intentTone(conversation.intent))}>
                          {intentLabel(conversation.intent)}
                        </span>
                        {conversation.humanTakeover ? (
                          <span className="inline-flex items-center gap-1 rounded-[4px] bg-gold-soft px-1.5 py-0.5 text-label font-medium text-gold-strong">
                            <PauseCircle className="size-3" aria-hidden="true" /> Human takeover
                          </span>
                        ) : null}
                        {conversation.reviewStatus === "approved" ? (
                          <span className="inline-flex items-center gap-1 rounded-[4px] bg-sage-soft px-1.5 py-0.5 text-label font-medium text-sage-strong">
                            <CheckCircle2 className="size-3" aria-hidden="true" /> Approved
                          </span>
                        ) : null}
                        {conversation.reviewStatus === "dismissed" ? (
                          <span className="inline-flex items-center gap-1 rounded-[4px] bg-muted px-1.5 py-0.5 text-label font-medium text-ink-soft">
                            <XCircle className="size-3" aria-hidden="true" /> Dismissed
                          </span>
                        ) : null}
                      </div>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </Panel>

        <div className="min-w-0 overflow-hidden rounded-[10px] border border-line bg-card">
          {!selected ? (
            <EmptyState icon={Inbox} title="Select a conversation" description="Choose a thread from the queue to review the full context and suggested reply." className="py-16" />
          ) : (
            <div className="flex h-full min-h-[72vh] flex-col">
              <div className="border-b border-line px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-[20px] font-semibold tracking-[-0.02em] text-foreground">{selected.leadName}</h3>
                      <span className={cn("inline-flex rounded-[4px] border px-1.5 py-0.5 text-label font-medium", intentTone(selected.intent))}>
                        {intentLabel(selected.intent)}
                      </span>
                      <span className="inline-flex rounded-[4px] bg-muted px-1.5 py-0.5 font-mono text-label text-ink-soft">
                        {(selected.confidence * 100).toFixed(0)}% confidence
                      </span>
                    </div>
                    <p className="mt-1 text-caption text-ink-soft">{selected.leadEmail} · {selected.company}</p>
                    <p className="mt-2 text-body font-medium text-foreground">{selected.subject}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono text-meta text-ink-muted">{formatRelative(selected.updatedAt)}</p>
                    <p className="mt-1 text-meta text-ink-muted">{API_MODE === "backend" && threadMessages ? threadMessages.length : selected.messages.length} messages</p>
                  </div>
                </div>

                {selected.intent === "angry_legal" ? (
                  <div className="mt-4 flex items-start gap-2 rounded-md border border-clay/25 bg-clay-soft/60 px-3 py-2.5">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0 text-clay-strong" aria-hidden="true" />
                    <p className="text-caption leading-relaxed text-clay-strong">
                      Angry/legal escalation: automatic AI sending is blocked. Human review is required. Do not send unless a human has explicitly approved the response.
                    </p>
                  </div>
                ) : null}

                {selected.humanTakeover ? (
                  <div className="mt-3 flex items-start gap-2 rounded-md border border-gold/25 bg-gold-soft/60 px-3 py-2.5">
                    <PauseCircle className="mt-0.5 size-4 shrink-0 text-gold-strong" aria-hidden="true" />
                    <p className="text-caption leading-relaxed text-gold-strong">
                      Human takeover is active. AI automatic replies are disabled for this conversation.
                    </p>
                  </div>
                ) : null}
              </div>

              <div className="grid min-h-0 flex-1 gap-0 lg:grid-cols-[minmax(0,1fr)_360px]">
                <div className="min-h-0 border-b border-line lg:border-r lg:border-b-0">
                  <div className="border-b border-line px-5 py-3">
                    <p className="font-mono text-label uppercase tracking-[0.12em] text-ink-muted">Conversation thread</p>
                  </div>
                  <div className="max-h-[48vh] space-y-3 overflow-y-auto px-5 py-4">
                    {(API_MODE === "backend" ? threadMessages ?? [] : selected.messages).map((message) => {
                      const isLead = message.direction === "inbound"
                      return (
                        <div key={message.id} className={cn("flex", isLead ? "justify-start" : "justify-end")}>
                          <div className={cn("max-w-[88%] rounded-[10px] border px-3.5 py-3", isLead ? "border-line bg-paper" : "border-[#d8ddd8] bg-[#f3f7f3]")}>
                            <div className="flex items-center gap-2">
                              <span className="inline-flex items-center gap-1 text-meta font-medium text-ink-soft">
                                {isLead ? <UserRound className="size-3.5" aria-hidden="true" /> : <Send className="size-3.5" aria-hidden="true" />}
                                {message.fromEmail}
                              </span>
                              <span className="font-mono text-meta text-ink-muted">{formatTime(message.sentAt)}</span>
                            </div>
                            <p className="mt-2 whitespace-pre-line text-body leading-[1.65] text-foreground">{message.body}</p>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>

                <div className="min-h-0">
                  <div className="border-b border-line px-5 py-3">
                    <p className="font-mono text-label uppercase tracking-[0.12em] text-ink-muted">AI review</p>
                  </div>
                  <div className="space-y-4 px-5 py-4">
                    {API_MODE === "backend" ? (
                    <div className="space-y-3">
                      <p className="text-meta text-ink-soft">
                        {workflowLoading ? "Loading workflow…" : latestAnalysis
                          ? `AI analysis: ${latestAnalysis.status}${latestAnalysis.safeErrorCode ? ` (${latestAnalysis.safeErrorCode})` : ""}`
                          : "No AI analysis recorded for the latest inbound email."}
                      </p>
                      {lastFailure && <p className="text-meta text-destructive">
                        Last recorded {lastFailure.stage} failure: {lastFailure.safeErrorCode === "embedding_provider_not_configured"
                          ? "Embedding provider is not configured."
                          : lastFailure.safeErrorCode === "no_relevant_context"
                            ? "No relevant approved knowledge is available."
                            : lastFailure.safeErrorCode ?? "Workflow failed."}
                        {" "}({new Date(lastFailure.occurredAt).toLocaleString()})
                      </p>}
                      <Button size="sm" variant="outline" disabled={workflowBusy || workflowLoading || !latestInbound} onClick={() => void runWorkflowAction("retry-ai")}>
                        Retry AI processing
                      </Button>
                      {currentApproval ? (
                        <>
                          <p className="text-meta text-ink-soft">
                            Approval: {currentApproval.status}; sending: {currentApproval.outbound.status}. To: {currentApproval.outbound.recipientEmail}
                          </p>
                          <p className="text-meta text-ink-soft">Subject: {currentApproval.draft.subject}</p>
                          <label htmlFor="approval-draft" className="text-meta font-medium text-ink-muted">Suggested reply</label>
                          <Textarea id="approval-draft" value={draft} onChange={(event) => setDraft(event.target.value)}
                            disabled={workflowBusy || currentApproval.status !== "pending"}
                            className="min-h-[220px] border-line bg-paper text-body" />
                          <div className="flex flex-wrap gap-2">
                            {currentApproval.status === "pending" && (
                              <>
                                <Button size="sm" disabled={workflowBusy || !draft.trim() || draft !== currentApproval.draft.bodyText} onClick={() => void runWorkflowAction("approve")}>Approve</Button>
                                <Button size="sm" variant="outline" disabled={workflowBusy || !draft.trim() || draft === currentApproval.draft.bodyText} onClick={() => void runWorkflowAction("edit")}>Save edit</Button>
                                <Button size="sm" variant="outline" disabled={workflowBusy} onClick={() => void runWorkflowAction("dismiss")}>Reject</Button>
                              </>
                            )}
                            {currentApproval.outbound.status === "approved" && <Button size="sm" disabled={workflowBusy} onClick={() => void runWorkflowAction("send")}>Send approved reply</Button>}
                            {currentApproval.outbound.status === "retry_pending" && <Button size="sm" disabled={workflowBusy} onClick={() => void runWorkflowAction("retry")}>Retry send</Button>}
                            {(currentApproval.outbound.status === "submission_unknown" || currentApproval.outbound.status === "sending") && <Button size="sm" variant="outline" disabled={workflowBusy} onClick={() => void runWorkflowAction("reconcile")}>Check Gmail submission</Button>}
                          </div>
                          <p className="text-meta text-ink-muted">Approval does not send email. Sending is a separate action.</p>
                        </>
                      ) : !workflowLoading && <p className="text-meta text-ink-soft">No pending or approved reply for this conversation.</p>}
                    </div>
                    ) : null}
                    <div>
                      <p className="text-meta font-medium text-ink-muted">Summary</p>
                      <p className="mt-1 text-caption leading-relaxed text-ink-soft">{selected.summary}</p>
                    </div>
                    <div>
                      <p className="text-meta font-medium text-ink-muted">Flag reason</p>
                      <p className="mt-1 text-caption leading-relaxed text-ink-soft">{selected.reason}</p>
                    </div>
                    {API_MODE === "mock" && <div>
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-meta font-medium text-ink-muted">Suggested reply</p>
                        <span className="rounded-[4px] bg-muted px-1.5 py-0.5 text-label font-medium text-ink-soft">
                          Editable
                        </span>
                      </div>
                      <label htmlFor="reply-draft" className="sr-only">Suggested reply</label>
                      <Textarea
                        id="reply-draft"
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        disabled={isBusy}
                        className="mt-2 min-h-[220px] border-line bg-paper text-body leading-[1.65]"
                      />
                      <p className="mt-2 text-meta text-ink-muted">
                        {selected.humanTakeover
                          ? "AI replies are disabled because a human has taken over this thread."
                          : "Approval records the reviewed draft only; it does not send an email."}
                      </p>
                    </div>}

                    {(actionError || currentWorkflow?.error || currentFailure?.error) ? <p className="rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-caption text-destructive">{actionError || currentWorkflow?.error || currentFailure?.error}</p> : null}
                    {actionNotice ? <p className="rounded-md border border-sage/20 bg-sage-soft/50 px-3 py-2 text-caption text-sage-strong">{actionNotice}</p> : null}

                    <div className="flex flex-wrap gap-2">
                      {API_MODE === "mock" && <Button onClick={() => void runAction("approve")} disabled={!canReviewDraft} className="h-9 gap-1.5 bg-ink text-caption text-primary-foreground hover:bg-ink/90">
                        {isBusy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="size-4" aria-hidden="true" />}
                        Approve draft
                      </Button>}
                      {API_MODE === "mock" && <Button variant="outline" onClick={() => void runAction("edit")} disabled={!canReviewDraft || !draftChanged} className="h-9 gap-1.5 border-line bg-card text-caption">
                        <Edit3 className="size-4" aria-hidden="true" />
                        Save edited draft
                      </Button>}
                      <Button variant="outline" onClick={() => void runAction("takeover")} disabled={isBusy || !actionAlertId || selected.humanTakeover} className="h-9 gap-1.5 border-line bg-card text-caption">
                        <PauseCircle className="size-4" aria-hidden="true" />
                        Take Over
                      </Button>
                      <Button variant="ghost" onClick={() => void runAction("dismiss")} disabled={isBusy || !actionAlertId || selected.reviewStatus !== "needs_review"} className="h-9 gap-1.5 text-caption text-ink-soft">
                        <XCircle className="size-4" aria-hidden="true" />
                        Dismiss
                      </Button>
                    </div>

                    <div className="border-t border-line pt-3">
                      <p className="font-mono text-label uppercase tracking-[0.12em] text-ink-muted">Status</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Badge variant="outline" className="border-line bg-paper text-ink-soft">
                          <Clock3 className="size-3.5" aria-hidden="true" />
                          {selected.reviewStatus.replace(/_/g, " ")}
                        </Badge>
                        {selected.humanTakeover ? <Badge variant="outline" className="border-gold/20 bg-gold-soft text-gold-strong">Human controlled</Badge> : <Badge variant="outline" className="border-line bg-paper text-ink-soft">AI assisted</Badge>}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
