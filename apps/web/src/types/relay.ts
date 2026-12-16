/**
 * Shared Relay domain types (MVP foundation).
 *
 * These types are intentionally frontend-owned view models/contracts.
 * Where the backend schema is still being confirmed with Sumit, keep the
 * mapping in src/services/api.ts and adjust these types only when the real
 * contract is known. Do not invent backend fields in UI code.
 */

import type { AgentRunState } from "@/types/dashboard"

/** Supported lead lifecycle states shown in the MVP. */
export type LeadStatus =
  | "new"
  | "contacted"
  | "replied"
  | "interested"
  | "unsubscribed"
  | "bounced"

export interface Lead {
  id: string
  name: string
  email: string
  company: string
  role?: string
  status: LeadStatus
  lastActivityAt: string
  source?: string
  humanTakeover?: boolean
}

/** MVP intent categories. Names should stay aligned with backend. */
export type IntentCategory =
  | "interested"
  | "meeting_request"
  | "pricing_question"
  | "faq"
  | "objection"
  | "not_now"
  | "unsubscribe"
  | "bounce"
  | "wrong_person"
  | "neutral"
  | "angry_legal"

export type IntentConfidence = number

export interface EmailMessage {
  id: string
  conversationId: string
  direction: "inbound" | "outbound"
  fromEmail: string
  toEmail: string
  subject: string
  body: string
  sentAt: string
  status?: "draft" | "sent" | "blocked" | "failed"
}

export type ConversationReviewStatus = "needs_review" | "approved" | "dismissed" | "taken_over"

export interface PriorityAlert {
  id: string
  conversationId: string
  leadId?: string
  leadName: string
  leadEmail: string
  company: string
  intent: IntentCategory
  confidence: IntentConfidence
  reason: string
  subject: string
  preview: string
  suggestedReply: string
  receivedAt: string
  status: ConversationReviewStatus
  humanTakeover: boolean
  urgent: boolean
}

export interface Conversation {
  id: string
  leadId?: string
  leadName: string
  leadEmail: string
  company: string
  subject: string
  status: "open" | "closed" | "needs_review"
  reviewStatus: ConversationReviewStatus
  intent: IntentCategory
  confidence: IntentConfidence
  urgency: "low" | "normal" | "high" | "urgent"
  reason: string
  summary: string
  humanTakeover: boolean
  messages: EmailMessage[]
  suggestedReply: string
  updatedAt: string
}

/** Actions supported by the Priority Alerts/Conversations workspace. */
export type AlertActionType = "approve" | "edit" | "dismiss" | "takeover"

export interface AgentStatus {
  state: AgentRunState
  sendingPaused: boolean
  pauseReason?: string | null
  updatedAt: string
}

export interface GlobalPauseState {
  paused: boolean
  state: AgentRunState
  updatedAt: string
  source: "mock" | "backend"
}

/** Human takeover is thread-level; AI replies must be disabled when true. */
export interface HumanTakeoverState {
  conversationId?: string
  active: boolean
  owner?: string
  since?: string
}

export type PipelineTraceSource = "mock" | "backend"

export type PipelineTraceStatus = "pending" | "running" | "success" | "warning" | "error" | "blocked"

export interface PipelineTraceEvent {
  id: string
  /** Stable name from backend when available (e.g. WEBHOOK_RECEIVED). */
  step: string
  label: string
  status: PipelineTraceStatus
  message?: string
  occurredAt: string
  source: PipelineTraceSource
  meta?: Record<string, unknown>
}

/** Generic API envelope support. Backend may return raw data or an envelope. */
export interface ApiEnvelope<T> {
  data?: T
  error?: string
  message?: string
}

export interface ApiErrorShape {
  status?: number
  message: string
  details?: unknown
}

export interface SimulateInboundPayload {
  fromEmail: string
  subject: string
  body: string
}

export interface PauseRequest {
  paused: boolean
  reason?: string
}

export interface PauseResponse {
  paused: boolean
  updatedAt?: string
}

export interface LeadImportRow {
  name: string
  email: string
  company: string
  role?: string
  status?: LeadStatus
  source?: string
}

export interface LeadImportRowResult {
  row: number
  email: string
  status: "imported" | "skipped" | "invalid"
  reason?: string
  lead?: Lead
}

export interface LeadImportSummary {
  imported: number
  skipped: number
  invalid: number
  total: number
  results: LeadImportRowResult[]
}

export type KnowledgeBaseCategory = "company_intro" | "pricing_policy" | "booking_link" | "tone_guidelines" | "other"

export interface KnowledgeBaseEntry {
  id: string
  title: string
  category: KnowledgeBaseCategory
  content: string
  approved: boolean
  updatedAt: string
}

export type IntentAutonomyMode = "human_approval" | "autopilot" | "human_escalation_required"

export type IntentRuleCategory =
  | "interested"
  | "meeting_request"
  | "pricing_question"
  | "faq"
  | "objection"
  | "not_now"
  | "unsubscribe"
  | "bounce"
  | "wrong_person"
  | "neutral"
  | "angry_legal"
  | "unknown"

export interface IntentRule {
  intent: IntentRuleCategory
  label: string
  description: string
  mode: IntentAutonomyMode
  locked: boolean
  reason?: string
}

export interface AgentRules {
  companyFacts: KnowledgeBaseEntry[]
  intentRules: IntentRule[]
  updatedAt: string
}

export type AuditOutcome = "Sent" | "Held for Approval" | "Blocked" | "Taken Over" | "Dismissed" | "Updated" | "Failed" | "Cancelled"

export interface AuditLogEntry {
  id: string
  timestamp: string
  leadName?: string
  leadEmail?: string
  event: string
  classification?: string
  confidence?: number
  ruleApplied?: string
  outcome: AuditOutcome
  source: "mock" | "backend" | "user" | "provider" | "worker"
  details?: string
}

export interface AnalyticsMetricsResponse {
  from: string
  to: string
  metrics: {
    totalLeads: number
    outboundMessagesSubmitted: number
    inboundReplies: number
    interestedLeads: number
    pendingApprovals: number
    blockedActions: number
  }
}
