/**
 * Centralized Relay API service (mock-first).
 *
 * Modes
 * - Mock mode (default): when VITE_API_URL is empty/undefined. Uses local state
 *   and emits predictable mock PIPELINE_TRACE events. No backend required.
 * - Backend mode: when VITE_API_URL is configured. Uses REST endpoints and
 *   connects to GET /api/events for real SSE pipeline events.
 *
 * Backend requests are centralized here; mock mode remains the default when
 * VITE_API_URL is empty.
 */

import type {
  AgentStatus,
  AnalyticsMetricsResponse,
  AgentRules,
  AlertActionType,
  AuditLogEntry,
  Conversation,
  EmailMessage,
  GlobalPauseState,
  IntentRule,
  Lead,
  LeadImportRow,
  LeadImportRowResult,
  LeadImportSummary,
  PauseRequest,
  PauseResponse,
  PipelineTraceEvent,
  PipelineTraceSource,
  PipelineTraceStatus,
  PriorityAlert,
  SimulateInboundPayload,
} from "@/types/relay"
import type { AgentRunState } from "@/types/dashboard"
import type { EmailAccount, GmailSyncRequest, GmailSyncSummary } from "@/types/email-account"
import type { KnowledgeCategory, KnowledgeSource, KnowledgeSourcesPage } from "@/types/knowledge"
import { createMockConversations, toPriorityAlert } from "@/services/mock/conversations-data"
import { getAccessToken } from "@/services/auth-session"
import { refreshAccessToken } from "@/services/auth-api"
import {
  API_BASE_URL,
  API_MODE,
  DEFAULT_TIMEOUT_MS,
  requestAuthenticatedJson,
  refreshAfterUnauthorized,
  type ApiError,
  type ApiMode,
} from "@/services/http-client"

export { API_BASE_URL, API_MODE }
export type { ApiError, ApiMode }
export type PipelineConnectionStatus = "disconnected" | "connecting" | "connected" | "mock"

export interface SseSubscription {
  unsubscribe: () => void
}

const SSE_RECONNECT_MS = 2_000
const MOCK_DELAY_MS = 420

type TraceListener = (event: PipelineTraceEvent) => void
type ConnectionListener = (status: PipelineConnectionStatus) => void

interface MockState {
  paused: boolean
  updatedAt: string
}

const mockState: MockState = {
  paused: false,
  updatedAt: new Date().toISOString(),
}

const traceListeners = new Set<TraceListener>()
const connectionListeners = new Set<ConnectionListener>()
let pipelineConnectionStatus: PipelineConnectionStatus = API_MODE === "mock" ? "mock" : "disconnected"

function createId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function wait(ms: number) {
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

async function request<T>(path: string, init: RequestInit = {}, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
  if (!API_BASE_URL) {
    throw new Error("Backend mode is not configured (VITE_API_URL is empty).")
  }

  return requestAuthenticatedJson(path, init, refreshAccessToken, { timeoutMs })
}

function emitTrace(event: PipelineTraceEvent) {
  for (const listener of traceListeners) listener(event)
}

function emitConnectionStatus(status: PipelineConnectionStatus) {
  pipelineConnectionStatus = status
  for (const listener of connectionListeners) listener(status)
}

export function getPipelineConnectionStatus(): PipelineConnectionStatus {
  return pipelineConnectionStatus
}

export function subscribePipelineConnection(listener: ConnectionListener): SseSubscription {
  connectionListeners.add(listener)
  listener(pipelineConnectionStatus)
  return {
    unsubscribe: () => {
      connectionListeners.delete(listener)
    },
  }
}

function makeTrace(
  step: string,
  label: string,
  status: PipelineTraceStatus,
  source: PipelineTraceSource,
  message?: string,
  meta?: Record<string, unknown>,
): PipelineTraceEvent {
  return {
    id: createId("trace"),
    step,
    label,
    status,
    message,
    occurredAt: new Date().toISOString(),
    source,
    meta,
  }
}

export function subscribePipelineTrace(listener: TraceListener): SseSubscription {
  traceListeners.add(listener)
  return {
    unsubscribe: () => {
      traceListeners.delete(listener)
    },
  }
}

let eventController: AbortController | null = null
let reconnectTimer: number | null = null
let reconnectAttempts = 0
let lastPipelineEventId: string | null = null

function closeSse() {
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  if (eventController) {
    eventController.abort()
    eventController = null
  }
}

function normalizeBackendTrace(payload: unknown): PipelineTraceEvent | null {
  if (!payload || typeof payload !== "object") return null
  const record = payload as Record<string, unknown>

  const step = typeof record.step === "string" ? record.step : typeof record.type === "string" ? record.type : null
  if (!step) return null

  const statusValue = typeof record.status === "string" ? record.status.toLowerCase() : "success"
  const allowed: PipelineTraceStatus[] = ["pending", "running", "success", "warning", "error", "blocked"]
  const status = (allowed.includes(statusValue as PipelineTraceStatus) ? statusValue : "success") as PipelineTraceStatus

  return {
    id: typeof record.id === "string" ? record.id : createId("trace"),
    step,
    label:
      typeof record.label === "string"
        ? record.label
        : step.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()),
    status,
    message: typeof record.message === "string" ? record.message : undefined,
    occurredAt:
      typeof record.occurredAt === "string"
        ? record.occurredAt
        : typeof record.timestamp === "string"
          ? record.timestamp
          : new Date().toISOString(),
    source: "backend",
    meta: record.meta && typeof record.meta === "object" ? (record.meta as Record<string, unknown>) : undefined,
  }
}

/**
 * Connects to backend SSE (GET /api/events) when in backend mode.
 * Safe to call multiple times; only one EventSource is kept.
 * In mock mode this is a no-op (mock traces are emitted locally).
 */
export function connectPipelineEvents(): SseSubscription {
  if (API_MODE !== "backend") {
    emitConnectionStatus("mock")
    return { unsubscribe: () => {} }
  }

  if (eventController || reconnectTimer !== null) {
    return { unsubscribe: () => {} }
  }

  const scheduleReconnect = () => {
    if (reconnectTimer !== null) return
    reconnectAttempts += 1
    const delay = Math.min(SSE_RECONNECT_MS * reconnectAttempts, 10_000)
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null
      open()
    }, delay)
  }

  const consumeStream = async (controller: AbortController) => {
    const fetchWithToken = (token: string | null) => {
      const headers = new Headers()
      if (token) headers.set("Authorization", `Bearer ${token}`)
      if (lastPipelineEventId) headers.set("Last-Event-ID", lastPipelineEventId)
      return fetch(`${API_BASE_URL}/api/events`, {
        credentials: "include",
        headers,
        signal: controller.signal,
      })
    }

    const tokenUsed = getAccessToken()
    let response = await fetchWithToken(tokenUsed)
    if (response.status === 401 && tokenUsed) {
      const retryToken = await refreshAfterUnauthorized(tokenUsed, refreshAccessToken)
      response = await fetchWithToken(retryToken)
    }

    if (!response.ok) {
      throw new Error(`Pipeline event stream failed (${response.status}).`)
    }
    if (!response.body) {
      throw new Error("Pipeline event stream did not provide a response body.")
    }

    reconnectAttempts = 0
    emitConnectionStatus("connected")
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ""
    let dataLines: string[] = []
    let eventName: string | null = null

    const dispatch = () => {
      if (dataLines.length > 0 && (eventName === null || eventName === "PIPELINE_TRACE")) {
        try {
          const trace = normalizeBackendTrace(JSON.parse(dataLines.join("\n")) as unknown)
          if (trace) emitTrace(trace)
        } catch {
          // Ignore malformed SSE payloads; backend contract may evolve.
        }
      }
      dataLines = []
      eventName = null
    }

    try {
      while (!controller.signal.aborted) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let newlineIndex = buffer.indexOf("\n")
        while (newlineIndex !== -1) {
          const line = buffer.slice(0, newlineIndex).replace(/\r$/, "")
          buffer = buffer.slice(newlineIndex + 1)
          if (line === "") {
            dispatch()
          } else if (!line.startsWith(":")) {
            const separator = line.indexOf(":")
            const field = separator < 0 ? line : line.slice(0, separator)
            const rawValue = separator < 0 ? "" : line.slice(separator + 1)
            const fieldValue = rawValue.startsWith(" ") ? rawValue.slice(1) : rawValue
            if (field === "data") dataLines.push(fieldValue)
            if (field === "event") eventName = fieldValue
            if (field === "id" && fieldValue && !fieldValue.includes("\0")) {
              lastPipelineEventId = fieldValue
            }
          }
          newlineIndex = buffer.indexOf("\n")
        }
      }
    } finally {
      await reader.cancel().catch(() => undefined)
      reader.releaseLock()
    }

    if (buffer.length > 0 && buffer.startsWith("data:")) {
      dataLines.push(buffer.slice(5).replace(/^ /, "").replace(/\r$/, ""))
    }
    if (dataLines.length > 0) dispatch()
  }

  const open = () => {
    closeSse()
    emitConnectionStatus("connecting")
    const controller = new AbortController()
    eventController = controller
    void consumeStream(controller)
      .catch(() => {
        if (controller.signal.aborted) return
        emitConnectionStatus("disconnected")
        scheduleReconnect()
      })
      .finally(() => {
        if (eventController === controller) eventController = null
        if (!controller.signal.aborted) {
          emitConnectionStatus("disconnected")
          scheduleReconnect()
        }
      })
  }

  open()

  return {
    unsubscribe: () => {
      closeSse()
      emitConnectionStatus("disconnected")
    },
  }
}

export function disconnectPipelineEvents() {
  closeSse()
  lastPipelineEventId = null
  if (API_MODE === "backend") emitConnectionStatus("disconnected")
}

/** Agent/system status. EXPECTED backend: GET /api/system/status */
export async function getAgentStatus(): Promise<AgentStatus> {
  if (API_MODE === "mock") {
    await wait(MOCK_DELAY_MS)
    return {
      state: mockState.paused ? "paused" : "running",
      sendingPaused: mockState.paused,
      pauseReason: mockState.paused ? "Paused by operator" : null,
      updatedAt: mockState.updatedAt,
    }
  }

  const data = await request<Partial<AgentStatus> & { paused?: boolean; sendingPaused?: boolean }>("/api/system/status")
  const paused = Boolean(data.sendingPaused ?? data.paused ?? data.state === "paused")
  const state: AgentRunState = data.state === "error"
    ? "error"
    : paused
      ? "paused"
      : "running"
  return {
    state,
    sendingPaused: paused,
    pauseReason: data.pauseReason ?? null,
    updatedAt: data.updatedAt ?? new Date().toISOString(),
  }
}

export async function getMetrics(): Promise<AnalyticsMetricsResponse | null> {
  if (API_MODE === "mock") return null
  return request<AnalyticsMetricsResponse>("/api/metrics")
}

/**
 * Global pause/resume. Controls outbound, follow-up, and rules workers.
 * EXPECTED backend: POST /api/system/pause { paused: boolean }
 * Response shape is handled defensively.
 */
export async function setGlobalSendingPaused(paused: boolean): Promise<GlobalPauseState> {
  if (API_MODE === "mock") {
    await wait(480)
    mockState.paused = paused
    mockState.updatedAt = new Date().toISOString()
    recordMockAuditLog({
      event: paused ? "Global sending paused" : "Global sending resumed",
      classification: "system",
      outcome: "Updated",
      ruleApplied: "Global pause control",
      details: paused ? "Outbound sending paused by operator (mock)." : "Outbound sending resumed by operator (mock).",
    })
    return {
      paused: mockState.paused,
      state: mockState.paused ? "paused" : "running",
      updatedAt: mockState.updatedAt,
      source: "mock",
    }
  }

  const body: PauseRequest = { paused }
  const data = await request<PauseResponse | { status?: string; state?: AgentRunState; sendingPaused?: boolean }>(
    "/api/system/pause",
    {
      method: "POST",
      body: JSON.stringify(body),
    },
  )

  const nextPaused =
    typeof (data as PauseResponse).paused === "boolean"
      ? (data as PauseResponse).paused
      : typeof (data as { sendingPaused?: boolean }).sendingPaused === "boolean"
        ? Boolean((data as { sendingPaused?: boolean }).sendingPaused)
        : (data as { state?: AgentRunState }).state === "paused"
          ? true
          : (data as { state?: AgentRunState }).state === "running"
            ? false
            : paused

  return {
    paused: nextPaused,
    state: (data as { state?: AgentRunState }).state ?? (nextPaused ? "paused" : "running"),
    updatedAt: (data as PauseResponse).updatedAt ?? new Date().toISOString(),
    source: "backend",
  }
}


let mockConversations: Conversation[] = createMockConversations()

function seedMockLeads(): Lead[] {
  const now = Date.now()
  return [
    { id: "lead-priya-raman", name: "Priya Raman", email: "priya@fathom.io", company: "Fathom", role: "Head of RevOps", status: "interested", lastActivityAt: new Date(now - 12 * 60_000).toISOString(), source: "Import" },
    { id: "lead-sofia-lindqvist", name: "Sofia Lindqvist", email: "sofia@nordkap.se", company: "Nordkap", role: "Operations Lead", status: "replied", lastActivityAt: new Date(now - 104 * 60_000).toISOString(), source: "Import" },
    { id: "lead-james-carter", name: "James Carter", email: "james.carter@northpeaklegal.com", company: "Northpeak Legal", role: "General Counsel", status: "replied", lastActivityAt: new Date(now - 18 * 60_000).toISOString(), source: "Import" },
    { id: "lead-hannah-lee", name: "Hannah Lee", email: "hannah.lee@brightwave.io", company: "Brightwave", role: "Growth Manager", status: "replied", lastActivityAt: new Date(now - 35 * 60_000).toISOString(), source: "Import" },
    { id: "lead-marcus-vale", name: "Marcus Vale", email: "marcus@latticehq.com", company: "Lattice", role: "Sales Director", status: "contacted", lastActivityAt: new Date(now - 3 * 60 * 60_000).toISOString(), source: "CSV" },
    { id: "lead-elena-park", name: "Elena Park", email: "elena.park@canopylabs.co", company: "Canopy Labs", role: "Founder", status: "new", lastActivityAt: new Date(now - 26 * 60 * 60_000).toISOString(), source: "Manual" },
  ]
}

let mockLeads: Lead[] = seedMockLeads()
let mockAuditLogs: AuditLogEntry[] = []
let mockRules: AgentRules = {
  companyFacts: [],
  intentRules: defaultIntentRules(),
  updatedAt: new Date().toISOString(),
}

function defaultIntentRules(): IntentRule[] {
  return [
    { intent: "interested", label: "Interested", description: "Lead shows positive interest or asks for next steps.", mode: "human_approval", locked: false },
    { intent: "meeting_request", label: "Meeting Request", description: "Lead asks to book time or a call/demo.", mode: "human_approval", locked: false },
    { intent: "pricing_question", label: "Pricing Question", description: "Lead asks about pricing, plans, or commercial terms.", mode: "human_approval", locked: false },
    { intent: "faq", label: "FAQ", description: "Lead asks a general product/process question.", mode: "human_approval", locked: false },
    { intent: "objection", label: "Objection", description: "Lead raises concern or pushback.", mode: "human_approval", locked: false },
    { intent: "not_now", label: "Not Now", description: "Lead is not ready right now.", mode: "human_approval", locked: false },
    { intent: "unsubscribe", label: "Unsubscribe", description: "Lead asks to stop contact.", mode: "human_approval", locked: false },
    { intent: "bounce", label: "Bounce", description: "Delivery failure / invalid address signal.", mode: "human_approval", locked: false },
    { intent: "wrong_person", label: "Wrong Person", description: "Contact is not the right person.", mode: "human_approval", locked: false },
    { intent: "neutral", label: "Neutral", description: "Neutral response that needs review.", mode: "human_approval", locked: false },
    { intent: "angry_legal", label: "Angry / Legal", description: "Hostile, legal, or compliance-risk message.", mode: "human_escalation_required", locked: true, reason: "Safety lock: legal/compliance risk requires human escalation. AI auto-send is never allowed." },
    { intent: "unknown", label: "Unknown", description: "Intent cannot be classified confidently.", mode: "human_escalation_required", locked: true, reason: "Safety lock: unknown intent requires human review/escalation before any action." },
  ]
}

function normalizeEmail(email: string) { return email.trim().toLowerCase() }

function cloneLeads(items: Lead[]) { return items.map((l) => ({ ...l })) }
function cloneRules(rules: AgentRules): AgentRules { return { updatedAt: rules.updatedAt, companyFacts: rules.companyFacts.map((f) => ({ ...f })), intentRules: rules.intentRules.map((r) => ({ ...r })) } }
function cloneLogs(items: AuditLogEntry[]) { return items.map((l) => ({ ...l })) }

export function recordMockAuditLog(entry: Omit<AuditLogEntry, "id" | "timestamp" | "source"> & { timestamp?: string; source?: AuditLogEntry["source"] }) {
  const log: AuditLogEntry = {
    id: createId("log"),
    timestamp: entry.timestamp ?? new Date().toISOString(),
    source: entry.source ?? "mock",
    ...entry,
  }
  mockAuditLogs = [log, ...mockAuditLogs].slice(0, 500)
  return log
}

function cloneConversations(items: Conversation[]): Conversation[] {
  return items.map((c) => ({ ...c, messages: c.messages.map((m) => ({ ...m })) }))
}

function sortAlerts(items: PriorityAlert[]): PriorityAlert[] {
  const rankIntent = (intent: PriorityAlert["intent"]) => {
    if (intent === "angry_legal") return 0
    if (intent === "interested") return 1
    if (intent === "pricing_question") return 2
    return 3
  }
  return [...items].sort((a, b) => {
    const urgent = Number(b.urgent) - Number(a.urgent)
    if (urgent !== 0) return urgent
    const intent = rankIntent(a.intent) - rankIntent(b.intent)
    if (intent !== 0) return intent
    return new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime()
  })
}

export async function getConversations(): Promise<Conversation[]> {
  if (API_MODE === "mock") {
    await wait(MOCK_DELAY_MS)
    return cloneConversations(mockConversations)
  }

  const first = await request<{ conversations: Conversation[]; pagination: { totalPages: number } }>(
    "/api/conversations?limit=100",
  )
  const conversations = [...first.conversations]
  for (let page = 2; page <= first.pagination.totalPages; page += 1) {
    const result = await request<{ conversations: Conversation[] }>(`/api/conversations?limit=100&page=${page}`)
    conversations.push(...result.conversations)
  }
  return conversations
}

export async function getRecentInbound(): Promise<EmailMessage[]> {
  if (API_MODE === "mock") {
    return cloneConversations(mockConversations)
      .flatMap((conversation) => conversation.messages)
      .filter((message) => message.direction === "inbound")
      .sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt))
      .slice(0, 25)
  }
  const result = await request<{ messages: EmailMessage[] }>("/api/conversations/recent-inbound")
  return result.messages
}

/** EXPECTED backend: GET /api/alerts */
export async function getAlerts(): Promise<PriorityAlert[]> {
  if (API_MODE === "mock") {
    await wait(MOCK_DELAY_MS)
    return sortAlerts(mockConversations.map(toPriorityAlert))
  }

  const data = await request<{ alerts?: PriorityAlert[] } | PriorityAlert[]>("/api/alerts")
  const alerts = Array.isArray(data) ? data : Array.isArray(data.alerts) ? data.alerts : []
  return sortAlerts(alerts)
}

export interface SubmitAlertActionInput {
  action: AlertActionType
  finalReply?: string
}

export interface SubmitAlertActionResult {
  ok: boolean
  conversation: Conversation
  alert: PriorityAlert
  source: ApiMode
}

/** EXPECTED backend: POST /api/alerts/:id/action */
export async function submitAlertAction(
  alertId: string,
  input: SubmitAlertActionInput,
): Promise<SubmitAlertActionResult> {
  if (API_MODE === "mock") {
    await wait(520)
    const index = mockConversations.findIndex((c) => `alert-${c.id}` === alertId || c.id === alertId)
    if (index < 0) throw new Error("Alert not found.")

    const existing = mockConversations[index]
    const now = new Date().toISOString()
    const next: Conversation = {
      ...existing,
      messages: existing.messages.map((m) => ({ ...m })),
      updatedAt: now,
    }

    if (input.action === "approve" || input.action === "edit") {
      if (next.humanTakeover && input.action === "approve") {
        // approval still records human action; no AI auto behavior.
      }
      if (next.intent === "angry_legal" && input.action === "approve") {
        // Manual approval is allowed only as explicit human action; do not auto-send.
      }
      const body = (input.finalReply ?? next.suggestedReply).trim()
      if (!body) throw new Error("Reply cannot be empty.")
      next.suggestedReply = body
      next.reviewStatus = "approved"
      next.status = "open"
    } else if (input.action === "dismiss") {
      next.reviewStatus = "dismissed"
      next.status = "closed"
    } else if (input.action === "takeover" || (input.action as string) === "take-over") {
      next.humanTakeover = true
      next.reviewStatus = "taken_over"
      next.status = "needs_review"
    }

    mockConversations = mockConversations.map((c, i) => (i === index ? next : c))
    recordMockAuditLog({
      event: input.action === "approve" ? "Draft approved" : input.action === "edit" ? "Reply draft updated" : input.action === "dismiss" ? "Alert dismissed" : "Human takeover",
      leadName: next.leadName,
      leadEmail: next.leadEmail,
      classification: next.intent,
      confidence: next.confidence,
      ruleApplied: input.action === "takeover" || (input.action as string) === "take-over" ? "Human takeover" : next.intent === "angry_legal" ? "Angry/legal escalation guard" : "Human review required",
      outcome: input.action === "approve" || input.action === "edit" ? "Updated" : input.action === "dismiss" ? "Dismissed" : "Taken Over",
      details: input.action === "edit" ? "Edited draft saved in mock mode; no email was sent." : input.action === "approve" ? "Human approval recorded in mock mode; no email was sent." : undefined,
    })
    return { ok: true, conversation: next, alert: toPriorityAlert(next), source: "mock" }
  }

  const data = await request<{ conversation?: Conversation; alert?: PriorityAlert } | Conversation>(
    `/api/alerts/${encodeURIComponent(alertId)}/action`,
    {
      method: "POST",
      body: JSON.stringify({ action: input.action, finalReply: input.finalReply }),
    },
  )

  const conversation = (data && typeof data === "object" && "conversation" in data ? data.conversation : data) as Conversation
  if (!conversation || !conversation.id) {
    throw new Error("Backend returned an unexpected alert action response.")
  }
  const alert = (data && typeof data === "object" && "alert" in data && data.alert ? data.alert : toPriorityAlert(conversation)) as PriorityAlert
  return { ok: true, conversation, alert, source: "backend" }
}

function toLeadFromConversation(c: Conversation): Lead {
  return {
    id: c.leadId ?? `lead-${c.id}`,
    name: c.leadName,
    email: c.leadEmail,
    company: c.company,
    status: c.intent === "interested" ? "interested" : c.reviewStatus === "needs_review" ? "replied" : "contacted",
    lastActivityAt: c.updatedAt,
    source: "Conversation",
    humanTakeover: c.humanTakeover,
  }
}

function mergeLeadsWithConversations(leads: Lead[], conversations: Conversation[]) {
  const byEmail = new Map(leads.map((l) => [normalizeEmail(l.email), { ...l }]))
  for (const c of conversations) {
    const key = normalizeEmail(c.leadEmail)
    const existing = byEmail.get(key)
    const derived = toLeadFromConversation(c)
    if (!existing) {
      byEmail.set(key, derived)
    } else {
      byEmail.set(key, {
        ...existing,
        name: existing.name || derived.name,
        company: existing.company || derived.company,
        lastActivityAt: new Date(existing.lastActivityAt) > new Date(derived.lastActivityAt) ? existing.lastActivityAt : derived.lastActivityAt,
        status: existing.status === "unsubscribed" || existing.status === "bounced" ? existing.status : derived.status === "interested" ? "interested" : existing.status === "new" ? "replied" : existing.status,
        humanTakeover: existing.humanTakeover || derived.humanTakeover,
      })
    }
  }
  return [...byEmail.values()].sort((a, b) => new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime())
}

export async function getLeads(): Promise<Lead[]> {
  if (API_MODE === "mock") {
    await wait(MOCK_DELAY_MS)
    mockLeads = mergeLeadsWithConversations(mockLeads, mockConversations)
    return cloneLeads(mockLeads)
  }
  const data = await request<{ leads: Lead[]; pagination: { totalPages: number } }>("/api/leads?limit=100")
  const leads = [...data.leads]
  for (let page = 2; page <= data.pagination.totalPages; page += 1) {
    const result = await request<{ leads: Lead[] }>(`/api/leads?limit=100&page=${page}`)
    leads.push(...result.leads)
  }
  return leads
}

export async function importLeads(rows: LeadImportRow[]): Promise<LeadImportSummary> {
  if (API_MODE === "mock") {
    await wait(650)
    const results: LeadImportRowResult[] = []
    const seen = new Set<string>()
    let imported = 0
    let skipped = 0
    let invalid = 0

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]
      const rowNum = i + 1
      const email = normalizeEmail(row.email ?? "")
      const name = (row.name ?? "").trim()
      const company = (row.company ?? "").trim()

      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        invalid++
        results.push({ row: rowNum, email: row.email ?? "", status: "invalid", reason: "Invalid or missing email." })
        continue
      }
      if (!name) {
        invalid++
        results.push({ row: rowNum, email, status: "invalid", reason: "Missing name." })
        continue
      }
      if (!company) {
        invalid++
        results.push({ row: rowNum, email, status: "invalid", reason: "Missing company." })
        continue
      }
      if (seen.has(email)) {
        skipped++
        results.push({ row: rowNum, email, status: "skipped", reason: "Duplicate email in import file." })
        continue
      }
      seen.add(email)

      const existing = mockLeads.find((l) => normalizeEmail(l.email) === email)
      if (existing) {
        if (existing.status === "unsubscribed" || existing.status === "bounced") {
          skipped++
          results.push({ row: rowNum, email, status: "skipped", reason: `Suppressed lead (${existing.status}) cannot be reactivated by CSV import.` })
          continue
        }
        skipped++
        results.push({ row: rowNum, email, status: "skipped", reason: "Lead already exists." })
        continue
      }

      const lead: Lead = {
        id: createId("lead"),
        name,
        email,
        company,
        role: row.role?.trim() || undefined,
        status: (row.status && ["new","contacted","replied","interested","unsubscribed","bounced"].includes(row.status) ? row.status : "new") as Lead["status"],
        lastActivityAt: new Date().toISOString(),
        source: row.source?.trim() || "CSV import",
      }

      // Never allow suppressed status to be introduced as active bypass; keep but mark clearly.
      if (lead.status === "unsubscribed" || lead.status === "bounced") {
        // allowed to import as suppressed record, but not reactivated; treat as imported with warning.
      }

      mockLeads = [lead, ...mockLeads]
      imported++
      results.push({ row: rowNum, email, status: "imported", lead })
    }

    recordMockAuditLog({
      event: "Leads imported",
      classification: "lead_import",
      outcome: "Updated",
      ruleApplied: "Duplicate/suppression validation",
      details: `Imported ${imported}, skipped ${skipped}, invalid ${invalid} (total ${rows.length}).`,
    })

    return { imported, skipped, invalid, total: rows.length, results }
  }

  const data = await request<LeadImportSummary>("/api/leads/import", {
    method: "POST",
    body: JSON.stringify({ leads: rows }),
  })
  return data
}

export async function getAgentRules(): Promise<AgentRules> {
  if (API_MODE === "mock") {
    await wait(MOCK_DELAY_MS)
    // enforce locks
    mockRules = {
      ...mockRules,
      intentRules: mockRules.intentRules.map((r) =>
        r.intent === "angry_legal" || r.intent === "unknown"
          ? { ...r, mode: "human_escalation_required", locked: true }
          : r
      ),
    }
    return cloneRules(mockRules)
  }
  const data = await request<AgentRules | { rules?: AgentRules }>("/api/rules")
  const rules = (data && typeof data === "object" && "rules" in data ? (data as { rules?: AgentRules }).rules : data) as AgentRules
  return rules
}

export async function updateAgentRules(payload: AgentRules): Promise<AgentRules> {
  if (API_MODE === "mock") {
    await wait(500)
    mockRules = {
      ...payload,
      updatedAt: new Date().toISOString(),
      intentRules: payload.intentRules.map((r) =>
        r.intent === "angry_legal" || r.intent === "unknown"
          ? { ...r, mode: "human_escalation_required", locked: true, reason: r.reason ?? (r.intent === "unknown" ? "Safety lock: unknown intent requires human review/escalation before any action." : "Safety lock: legal/compliance risk requires human escalation. AI auto-send is never allowed.") }
          : { ...r, locked: false }
      ),
      companyFacts: payload.companyFacts.map((f) => ({ ...f, updatedAt: f.updatedAt || new Date().toISOString() })),
    }
    recordMockAuditLog({
      event: "Agent rules updated",
      classification: "rules",
      outcome: "Updated",
      ruleApplied: "Safety locks enforced (angry_legal/unknown)",
      details: `Knowledge base entries: ${mockRules.companyFacts.length}. Intent rules updated.`,
    })
    return cloneRules(mockRules)
  }
  const data = await request<AgentRules>("/api/rules", { method: "PUT", body: JSON.stringify(payload) })
  return data
}

export async function getAuditLogs(): Promise<AuditLogEntry[]> {
  if (API_MODE === "mock") {
    await wait(MOCK_DELAY_MS)
    return cloneLogs(mockAuditLogs)
  }
  const data = await request<{ logs?: AuditLogEntry[] } | AuditLogEntry[]>("/api/logs")
  const logs = Array.isArray(data) ? data : Array.isArray(data.logs) ? data.logs : []
  return logs
}

export async function getKnowledgeSources(page = 1): Promise<KnowledgeSourcesPage> {
  const query = new URLSearchParams({ page: String(page), limit: "50" })
  return request<KnowledgeSourcesPage>(`/api/knowledge-base?${query.toString()}`)
}

export async function createKnowledgeFaq(input: {
  title: string
  category: KnowledgeCategory
  question: string
  answer: string
}): Promise<KnowledgeSource> {
  const result = await request<{ source: KnowledgeSource }>("/api/knowledge-base/faqs", {
    method: "POST",
    body: JSON.stringify(input),
  })
  return result.source
}

export async function createKnowledgeDocument(
  title: string,
  category: KnowledgeCategory,
  file: File,
): Promise<KnowledgeSource> {
  const query = new URLSearchParams({ title, category })
  const mimeType = file.type || ({
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".txt": "text/plain",
  }[file.name.slice(file.name.lastIndexOf(".")).toLowerCase()] ?? "")
  if (!mimeType) throw new Error("Choose a PDF, DOCX, or plain-text file.")
  const result = await request<{ source: KnowledgeSource }>(
    `/api/knowledge-base/documents?${query.toString()}`,
    {
      method: "POST",
      headers: { "Content-Type": mimeType },
      body: file,
    },
  )
  return result.source
}

export async function submitKnowledgeSource(entryId: string): Promise<KnowledgeSource> {
  const result = await request<{ source: KnowledgeSource }>(
    `/api/knowledge-base/${encodeURIComponent(entryId)}/submit`,
    { method: "POST" },
  )
  return result.source
}

export async function approveKnowledgeSource(entryId: string): Promise<KnowledgeSource> {
  const result = await request<{ source: KnowledgeSource }>(
    `/api/knowledge-base/${encodeURIComponent(entryId)}/approve`,
    { method: "POST" },
  )
  return result.source
}

export async function rejectKnowledgeSource(entryId: string): Promise<KnowledgeSource> {
  const result = await request<{ source: KnowledgeSource }>(
    `/api/knowledge-base/${encodeURIComponent(entryId)}/reject`,
    { method: "POST", body: JSON.stringify({}) },
  )
  return result.source
}

export async function archiveKnowledgeSource(entryId: string): Promise<void> {
  await request<void>(`/api/knowledge-base/${encodeURIComponent(entryId)}`, {
    method: "DELETE",
  })
}

export async function getEmailAccounts(): Promise<EmailAccount[]> {
  const result = await request<{ emailAccounts: EmailAccount[] }>("/api/email-accounts")
  return result.emailAccounts
}

export async function getGoogleAuthorizationUrl(): Promise<string> {
  const result = await request<{ authorizationUrl: string }>("/api/email-accounts/google/connect")
  const authorizationUrl = new URL(result.authorizationUrl)
  if (authorizationUrl.origin !== "https://accounts.google.com") {
    throw new Error("The backend returned an unexpected Google authorization URL.")
  }
  return authorizationUrl.toString()
}

export async function syncEmailAccount(
  accountId: string,
  options: GmailSyncRequest,
): Promise<GmailSyncSummary> {
  return request<GmailSyncSummary>(`/api/email-accounts/${encodeURIComponent(accountId)}/sync`, {
    method: "POST",
    body: JSON.stringify(options),
  }, 180_000)
}

export interface ReplyApproval {
  id: string
  conversationId: string
  outboundMessageId: string
  status: "pending" | "approved" | "rejected" | "cancelled" | "expired"
  draft: { subject: string; bodyText: string; sourceMessageId: string | null }
  outbound: { status: string; recipientEmail: string; accountEmail: string }
}

export interface EmailAnalysis {
  emailMessageId: string | null
  status: "queued" | "running" | "succeeded" | "failed" | "blocked" | "cancelled"
  safeErrorCode: string | null
}

export interface WorkflowFailure {
  stage: "intelligence" | "drafting" | "approval"
  safeErrorCode: string | null
  occurredAt: string
}

export async function getLastWorkflowFailure(messageId: string): Promise<WorkflowFailure | null> {
  const result = await request<{ failure: WorkflowFailure | null }>(
    `/api/ai/workflows/messages/${encodeURIComponent(messageId)}/last-failure`,
  )
  return result.failure
}

export async function getConversationAnalyses(conversationId: string): Promise<EmailAnalysis[]> {
  const result = await request<{ analyses: EmailAnalysis[] }>(
    `/api/ai/intelligence/conversations/${encodeURIComponent(conversationId)}?limit=20`,
  )
  return result.analyses
}

export async function getConversationMessages(conversationId: string): Promise<EmailMessage[]> {
  const path = `/api/conversations/${encodeURIComponent(conversationId)}/messages?limit=100`
  const first = await request<{ messages: EmailMessage[]; pagination: { totalPages: number } }>(path)
  const messages = [...first.messages]
  for (let page = 2; page <= first.pagination.totalPages; page += 1) {
    const result = await request<{ messages: EmailMessage[] }>(`${path}&page=${page}`)
    messages.push(...result.messages)
  }
  return messages
}

export async function getConversationApprovals(conversationId: string): Promise<ReplyApproval[]> {
  const query = `conversationId=${encodeURIComponent(conversationId)}&limit=100`
  const [pending, approved] = await Promise.all([
    request<{ items: ReplyApproval[] }>(`/api/ai/approvals?${query}&status=pending`),
    request<{ items: ReplyApproval[] }>(`/api/ai/approvals?${query}&status=approved`),
  ])
  return [...pending.items, ...approved.items]
}

export async function updateReplyApproval(
  approvalId: string,
  action: "approve" | "dismiss" | "request-changes",
  changes?: { subject: string; bodyText: string },
): Promise<ReplyApproval> {
  const result = await request<{ approval: ReplyApproval }>(
    `/api/ai/approvals/${encodeURIComponent(approvalId)}/${action}`,
    { method: "POST", body: JSON.stringify(changes ?? {}) },
  )
  return result.approval
}

export async function sendApprovedReply(messageId: string, action: "send" | "retry" | "reconcile"): Promise<void> {
  await request(`/api/outbound/messages/${encodeURIComponent(messageId)}/${action}`, {
    method: "POST",
    body: JSON.stringify({}),
  }, 60_000)
}

export async function retryEmailWorkflow(messageId: string): Promise<void> {
  await request(`/api/ai/workflows/messages/${encodeURIComponent(messageId)}/retry`, {
    method: "POST",
    body: JSON.stringify({}),
  })
}

export async function disconnectEmailAccount(accountId: string): Promise<void> {
  await request<void>(`/api/email-accounts/${encodeURIComponent(accountId)}`, {
    method: "DELETE",
  })
}
export interface SimulateInboundResult {
  accepted: boolean
  source: ApiMode
  conversation?: Conversation
  alert?: PriorityAlert
}

function classifyMockInbound(payload: SimulateInboundPayload): {
  intent: Conversation["intent"]
  confidence: number
  urgency: Conversation["urgency"]
  summary: string
  reason: string
  suggestedReply: string
  blocked: boolean
} {
  const text = `${payload.subject} ${payload.body}`.toLowerCase()
  if (/(gdpr|legal|lawyer|report|spam violation|stop emailing|unsubscribe me immediately)/.test(text)) {
    return {
      intent: "angry_legal",
      confidence: 0.99,
      urgency: "urgent",
      summary: "Sender demanded removal and used legal/GDPR escalation language. This requires immediate human review.",
      reason: "Legal/GDPR escalation language detected. Automatic AI sending is blocked.",
      suggestedReply:
        "Hi,\n\nUnderstood â€” Iâ€™ve removed you from our outreach and we will not contact you again. If you need written confirmation, I can provide it.\n\nMaya",
      blocked: true,
    }
  }
  if (/(pricing|price|cost|enterprise|seat|discount|quote)/.test(text)) {
    return {
      intent: "pricing_question",
      confidence: 0.93,
      urgency: "normal",
      summary: "Sender asked a pricing question and is evaluating options; a clear, human-reviewed answer is needed.",
      reason: "Pricing intent detected. Draft requires human review before sending.",
      suggestedReply:
        "Hi,\n\nThanks for reaching out. I can share pricing for your team size and walk through annual options if helpful.\n\nIf you share your seat count and timeline, Iâ€™ll confirm the best fit.\n\nMaya",
      blocked: false,
    }
  }
  if (/(demo|book|meeting|call|tomorrow|schedule|interested|great)/.test(text)) {
    return {
      intent: "interested",
      confidence: 0.96,
      urgency: "high",
      summary: "Sender expressed interest and asked for a next step/demo. This is a high-priority reply.",
      reason: "Positive buying intent detected; draft is ready for human approval.",
      suggestedReply:
        "Hi,\n\nGreat to hear. Iâ€™d be happy to book a 15-minute demo tomorrow.\n\nWhat time works best for you, and which time zone should I use?\n\nMaya",
      blocked: false,
    }
  }
  return {
    intent: "faq",
    confidence: 0.86,
    urgency: "normal",
    summary: "Sender asked a general question. A suggested reply was drafted for review.",
    reason: "General question detected; human review recommended.",
    suggestedReply:
      "Hi,\n\nThanks for your message â€” happy to help. Could you share a bit more detail so I can point you to the right answer?\n\nMaya",
    blocked: false,
  }
}

function makeConversationFromInbound(payload: SimulateInboundPayload, now: string): { conversation: Conversation; created: boolean } {
  const fromEmail = payload.fromEmail.trim().toLowerCase()
  const existingIndex = mockConversations.findIndex((c) => c.leadEmail.toLowerCase() === fromEmail)
  const classification = classifyMockInbound(payload)
  const inboundMessage = {
    id: createId("msg"),
    conversationId: "",
    direction: "inbound" as const,
    fromEmail: payload.fromEmail,
    toEmail: "maya@vestralabs.com",
    subject: payload.subject,
    body: payload.body,
    sentAt: now,
    status: undefined,
  }

  if (existingIndex >= 0) {
    const existing = mockConversations[existingIndex]
    const next: Conversation = {
      ...existing,
      subject: payload.subject || existing.subject,
      status: "needs_review",
      reviewStatus: "needs_review",
      intent: classification.intent,
      confidence: classification.confidence,
      urgency: classification.urgency,
      reason: classification.reason,
      summary: classification.summary,
      suggestedReply: classification.suggestedReply,
      updatedAt: now,
      messages: [...existing.messages.map((m) => ({ ...m })), { ...inboundMessage, conversationId: existing.id }],
      // Preserve human takeover: no AI auto-reply; still record inbound for human handling.
      humanTakeover: existing.humanTakeover,
    }
    mockConversations = mockConversations.map((c, i) => (i === existingIndex ? next : c))
    return { conversation: next, created: false }
  }

  const localPart = payload.fromEmail.split("@")[0] ?? "lead"
  const leadName = localPart
    .split(/[._-]+/)
    .filter(Boolean)
    .map((p) => p.slice(0, 1).toUpperCase() + p.slice(1))
    .join(" ") || "New Lead"
  const company = (payload.fromEmail.split("@")[1] ?? "unknown").split(".")[0] ?? "Unknown"
  const companyName = company.slice(0, 1).toUpperCase() + company.slice(1)
  const id = createId("conv")
  const conversation: Conversation = {
    id,
    leadId: createId("lead"),
    leadName,
    leadEmail: payload.fromEmail,
    company: companyName,
    subject: payload.subject || "Inbound reply",
    status: "needs_review",
    reviewStatus: "needs_review",
    intent: classification.intent,
    confidence: classification.confidence,
    urgency: classification.urgency,
    reason: classification.reason,
    summary: classification.summary,
    humanTakeover: false,
    suggestedReply: classification.suggestedReply,
    updatedAt: now,
    messages: [
      {
        id: createId("msg"),
        conversationId: id,
        direction: "outbound",
        fromEmail: "maya@vestralabs.com",
        toEmail: payload.fromEmail,
        subject: payload.subject || "Outbound message",
        body: "Hi,\n\nFollowing up in case this is relevant.\n\nMaya",
        sentAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
        status: "sent",
      },
      { ...inboundMessage, conversationId: id },
    ],
  }
  mockConversations = [conversation, ...mockConversations]
  return { conversation, created: true }
}

async function runMockPipelineTrace(payload: SimulateInboundPayload, conversation: Conversation, created: boolean) {
  const isAngryLegal = conversation.intent === "angry_legal"
  const steps: Array<[string, string, PipelineTraceStatus, string, number?]> = [
    ["WEBHOOK_RECEIVED", "Webhook Received", "success", `Inbound reply received from ${payload.fromEmail}.`, 350],
    ["WEBHOOK_DEDUPLICATED", "Webhook Deduplicated", "success", "No duplicate webhook event detected.", 350],
    ["THREAD_MATCHED", "Thread Matched", "success", created ? "No existing thread found; new conversation created (mock)." : "Reply matched to an existing conversation thread.", 400],
    ["PRE_FILTER", "Deterministic Pre-Filter", "success", "Message passed deterministic safety/relevance checks.", 350],
    ["LANGGRAPH_CLASSIFY", "LangGraph Classification", "running", "Classifying intent and confidence (mock)...", 700],
    ["LANGGRAPH_CLASSIFY", "LangGraph Classification", "success", "Classification complete (mock).", 250],
    ["INTENT_CLASSIFIED", "Intent Classified", "success", `Intent: ${conversation.intent} (${Math.round(conversation.confidence * 100)}% confidence).`, 350],
    ["POLICY_GATE", "Policy Gate", isAngryLegal ? "blocked" : "success", isAngryLegal ? "Angry/legal escalation detected. Auto-send blocked by policy." : "Policy checks passed. Response may proceed only with human review.", 350],
    ["GROUNDED_DRAFT", "Grounded Draft", "success", "Suggested reply drafted for human review (mock, not sent).", 400],
    ["HUMAN_APPROVAL_REQUIRED", "Human Approval Required", isAngryLegal ? "blocked" : "success", isAngryLegal ? "Human escalation required. AI must not auto-send." : "Conversation queued for human approval. No automatic send.", 350],
    [isAngryLegal ? "ACTION_BLOCKED" : "EMAIL_SENT", isAngryLegal ? "Action Blocked" : "Email Sent or Action Blocked", "blocked", isAngryLegal ? "No automated reply sent. Conversation flagged for human handling." : "No email sent automatically. Human approval is required before sending (mock).", 0],
  ]

  for (const [step, label, status, message, delayMs] of steps) {
    emitTrace(makeTrace(step, label, status, "mock", message, {
      fromEmail: payload.fromEmail,
      subject: payload.subject,
      conversationId: conversation.id,
      intent: conversation.intent,
    }))
    if (delayMs) await wait(delayMs)
  }
}

/**
 * Simulate inbound reply.
 * Backend mode: POST /api/dev/inbound/simulate (development only).
 * Mock mode: emits a timed local PIPELINE_TRACE sequence (clearly marked mock)
 * and updates the shared mock conversation store.
 */
export async function simulateInboundReply(payload: SimulateInboundPayload): Promise<SimulateInboundResult> {
  if (API_MODE === "backend") {
    await request<unknown>("/api/dev/inbound/simulate", {
      method: "POST",
      body: JSON.stringify(payload),
    })
    return { accepted: true, source: "backend" }
  }

  const now = new Date().toISOString()
  const { conversation, created } = makeConversationFromInbound(payload, now)
  recordMockAuditLog({
    event: created ? "Inbound reply simulated (new conversation)" : "Inbound reply simulated",
    leadName: conversation.leadName,
    leadEmail: conversation.leadEmail,
    classification: conversation.intent,
    confidence: conversation.confidence,
    ruleApplied: conversation.intent === "angry_legal" ? "Angry/legal escalation guard" : "Human review required",
    outcome: conversation.intent === "angry_legal" ? "Blocked" : "Held for Approval",
    details: "Mock simulation via Live Agent Trace / Simulator (no real email received/sent).",
  })
  // Run trace async so the drawer can show steps arriving over time.
  void runMockPipelineTrace(payload, conversation, created)
  return { accepted: true, source: "mock", conversation, alert: toPriorityAlert(conversation) }
}

export function getApiMode(): ApiMode {
  return API_MODE
}





