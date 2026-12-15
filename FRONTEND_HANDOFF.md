# FRONTEND_HANDOFF.md

## Purpose
This document is for Sumit (backend owner) to integrate the independently built backend (Node.js/Express/Prisma/PostgreSQL/BullMQ/LangGraph.js) with the existing Relay frontend in this repo.

**Important:** this repository currently contains the frontend (`apps/web`) plus shared POSCIG knowledge files (`shared/knowledge`). There is no backend implementation in this repo. API contracts below are **frontend integration assumptions/proposals** based on the current frontend code (`apps/web/src/services/api.ts`), not confirmed backend endpoints.

## A. Completed frontend functionality (current state)

### Implemented UI/workflows
- **Overview dashboard** (warm editorial style, preserved): metrics, priority alerts preview, agent status, sending activity, follow-up queue, recent activity, loading/empty/error states.
- **Conversations + Alerts split-pane workspace**: priority-sorted queue, conversation thread + suggested reply panel, filters (All / Needs Review / Urgent / Taken Over), actions **Approve & Send**, **Edit & Send**, **Dismiss**, **Take Over** (human takeover disables AI reply actions in UI).
- **Global Pause All Sending** (header toggle): wired through shared dashboard state/API service; intended to control outbound sending only.
- **Live Pipeline Trace drawer** ("Live Agent Trace / Simulator"): opens from header on any screen; shows chronological pipeline events (step, status, message/detail, timestamp, source mock/backend), clear trace, connection state, empty/disconnected states.
- **Inbound Reply Simulator** (inside drawer): from-email/subject/body + presets (Interested Lead, Pricing Question, Angry/Legal Threat). Mock mode emits timed trace and updates shared state; backend mode POSTs webhook and waits for real SSE events.
- **Leads management**: leads table (name/email/company/status/last activity), search, status filters, sorting, loading/empty/error states.
- **CSV import** modal: upload `.csv` or paste CSV, parse/validate/preview rows, duplicate detection, suppressed/unsubscribed protection (no reactivation via CSV), row-level reasons, import summary.
- **Agent Configuration** page:
  - **Approved Company Facts — Source of Truth** (knowledge base entries): add/edit/delete/view; categories (Company Intro, Pricing Policy, Booking Link, Tone Guidelines, Other), approval flag, last updated timestamp. No POSCIG facts invented.
  - **Intent Autonomy Matrix**: per-intent mode config (Approval / Autopilot config), current status, locked categories.
- **Analytics / Activity Logs** page: summary metrics from shared frontend state + audit trail table (timestamp, lead, event/classification, confidence, rule applied, outcome), search/filter/sort, loading/empty/error.
- **Settings** page (small summary): API mode, SSE connection status, daily sending cap placeholder (not exposed by confirmed backend contract).

### Frontend behavior/architecture notes
- **Mock-first**: if `VITE_API_URL` is empty, frontend runs in mock mode (local in-memory state). If set, frontend uses backend mode (`fetch` REST + `EventSource` SSE).
- **Single shared state**: `DashboardProvider` + `useDashboard` is the source of truth for dashboard/conversations/leads/rules/audit/pipeline state. UI pages call the centralized API service (`apps/web/src/services/api.ts`).
- **Safety behavior in UI/mock**:
  - `angry_legal` is treated as high-risk: blocked from auto-send in mock trace, escalated to human review; UI locks it to Human Escalation Required.
  - `unknown` is locked to Human Escalation Required in rules UI/mock.
  - Frontend toggles are **configuration/UI only**. Backend must enforce real sending/approval/escalation policy.
- **No real email claims in mock mode**: mock actions/traces are labeled mock and should not be interpreted as real delivery.

## B. Remaining frontend polish / known limitations (not implemented)
- **Conversations nav badge is static (`12`)** in navigation config; should become dynamic from shared state.
- **Mock state resets on full reload** (in-memory only). No persistence.
- **Backend auth/token header handling not implemented/aligned**. Current `request()` sends JSON `Content-Type` only; no auth token/cookie strategy.
- **Activity logs are not real-time** in backend mode (frontend refreshes after known actions; no SSE/log subscription).
- **Analytics metrics are frontend-derived** from currently loaded shared state (not backend aggregates).
- **Daily sending cap not exposed/controlled** (no confirmed backend contract/endpoint/UI control).
- **CSV parser is simple** (basic comma/quoted CSV) for demo/test imports; not a full spreadsheet-grade parser.
- **Backend contract mismatch handling is defensive but limited**; final schemas must be aligned with Sumit.
- **No pagination/virtualization** for large lead/log/conversation datasets.

## C. Proposed backend API contracts (frontend assumptions)

Source of truth for current frontend assumptions: `apps/web/src/services/api.ts` (and related frontend types under `apps/web/src/types/relay.ts`).

### Common frontend request/response behavior
- Base URL: `VITE_API_URL` (no trailing slash required). Frontend calls `${VITE_API_URL}${path}`.
- REST requests use `fetch` with `Content-Type: application/json` and timeout (~12s).
- Frontend accepts either **raw JSON** or **envelope** `{ "data": ... }`.
- Error handling reads `message` or `error` from JSON when present.
- **Uncertain:** authentication (Bearer token/cookie), CORS, pagination, rate limiting, error schema standard.

### 1) System status / global pause
- `GET /api/system/status` (expected)
  - Response (accepted defensively by frontend): 
    - `state?: "running" | "paused" | "error" | ...` (frontend maps to dashboard run state)
    - `sendingPaused?: boolean` (preferred)
    - `paused?: boolean` (legacy/alternative)
    - `pauseReason?: string | null`
    - `updatedAt?: string` (ISO)
- `POST /api/system/pause` (expected)
  - Request body: `{ "paused": boolean }`
  - Response (accepted defensively): `{ "paused"?: boolean, "sendingPaused"?: boolean, "state"?: string, "updatedAt"?: string }` or wrapped in `data`
- **Uncertain:** exact field names, auth requirements, pause scope semantics (global outbound only is frontend assumption).

### 2) Conversations / alerts
- `GET /api/conversations` (expected)
  - Response: `Conversation[]` OR `{ "conversations": Conversation[] }` (or `{data: ...}`)
- `GET /api/alerts` (expected)
  - Response: `PriorityAlert[]` OR `{ "alerts": PriorityAlert[] }` (or `{data: ...}`)
- **Uncertain:** full Conversation/PriorityAlert schemas, pagination/filter params, sorting contract, IDs.

### 3) Alert actions (human review / takeover)
- `POST /api/alerts/:id/action` (expected; `:id` is alert/conversation identifier used by frontend)
  - Request body: `{ "action": "approve" | "edit" | "dismiss" | "takeover" | "take-over", "finalReply"?: string }`
  - Response (accepted defensively): `Conversation` OR `{ "conversation": Conversation, "alert"?: PriorityAlert }` (or `{data: ...}`)
- Frontend behavior notes:
  - Marks conversation as handled/taken-over locally after success.
  - For mock mode only, UI labels send as mock/not real delivery.
- **Uncertain:** action enum values, whether backend actually sends email on approve/edit, idempotency, audit event creation, required fields.

### 4) Leads retrieval / CSV import
- `GET /api/leads` (expected)
  - Response: `Lead[]` OR `{ "leads": Lead[] }`
- `POST /api/leads/import` (expected)
  - Request body: `{ "leads": LeadImportRow[] }`
    - `LeadImportRow`: `{ name: string, email: string, company: string, role?: string, status?: "new"|"contacted"|"replied"|"interested"|"unsubscribed"|"bounced", source?: string }`
  - Response: `LeadImportSummary` (preferred)
    - `{ imported: number, skipped: number, invalid: number, total: number, results: LeadImportRowResult[] }`
    - `LeadImportRowResult`: `{ row: number, email: string, status: "imported"|"skipped"|"invalid", reason?: string, lead?: Lead }`
- **Uncertain:** backend validation rules, dedupe keys, suppression/reactivation policy, partial success semantics, max batch size.

### 5) Agent rules / approved company facts
- `GET /api/rules` (expected)
  - Response: `AgentRules` OR `{ "rules": AgentRules }`
- `PUT /api/rules` (expected)
  - Request body: `AgentRules`
  - Response: `AgentRules` (or wrapped)
- Proposed `AgentRules` shape (frontend):
  - `{ companyFacts: KnowledgeBaseEntry[], intentRules: IntentRule[], updatedAt: string }`
  - `KnowledgeBaseEntry`: `{ id: string, title: string, category: "company_intro"|"pricing_policy"|"booking_link"|"tone_guidelines"|"other", content: string, approved: boolean, updatedAt: string }`
  - `IntentRule`: `{ intent: string, label: string, description: string, mode: "human_approval"|"autopilot"|"human_escalation_required", locked: boolean, reason?: string }`
- **Uncertain:** IDs ownership (client vs server), validation, versioning/concurrency, server-side lock enforcement (required).

### 6) Audit logs
- `GET /api/logs` (expected)
  - Response: `AuditLogEntry[]` OR `{ "logs": AuditLogEntry[] }`
- Proposed `AuditLogEntry` shape (frontend):
  - `{ id: string, timestamp: string, leadName?: string, leadEmail?: string, event: string, classification?: string, confidence?: number, ruleApplied?: string, outcome: "Sent"|"Held for Approval"|"Blocked"|"Taken Over"|"Dismissed"|"Updated", source?: "mock"|"backend"|"user", details?: string }`
- **Uncertain:** pagination/filtering, immutable audit guarantees, event taxonomy.

### 7) Inbound email webhook (simulator target / real inbound)
- `POST /api/webhooks/email-inbound` (expected)
  - Request body (`SimulateInboundPayload`): `{ fromEmail: string, subject: string, body: string }`
  - Response: frontend currently ignores body (treats 2xx as accepted)
- Frontend behavior:
  - In backend mode, simulator POSTs payload then waits for SSE trace/events; it does **not** fabricate trace steps.
- **Uncertain:** real webhook auth/signature verification, provider payload format, dedupe keys, async processing response.

### 8) SSE event stream (pipeline trace)
- `GET /api/events` (EventSource)
  - Frontend connects in backend mode and listens to:
    - `message` (default)
    - named event: `PIPELINE_TRACE`
  - Reconnect: frontend auto-reconnects after ~2s on error.
- Frontend-expected normalized trace shape (`PipelineTraceEvent` in `src/types/relay.ts`):
  - `id: string`
  - `step: string` (machine key, e.g. `WEBHOOK_RECEIVED`, `INTENT_CLASSIFIED`, `POLICY_GATE`, `HUMAN_APPROVAL_REQUIRED`, etc.)
  - `label: string` (human-readable)
  - `status: "pending" | "running" | "success" | "warning" | "error" | "blocked"`
  - `message?: string`
  - `occurredAt?: string` (ISO timestamp)
  - `conversationId?: string`
  - `leadId?: string`
  - `source: "mock" | "backend"`
  - `meta?: Record<string, unknown>`
- Frontend normalization currently accepts flexible backend payloads (defensive):
  - `step` or `type` required (string)
  - `status` optional (defaults to `success` if unknown)
  - `label` optional (derived from `step`)
  - `timestamp` or `occurredAt` accepted
- **Uncertain:** event envelope, event naming, guaranteed step taxonomy, correlation IDs, heartbeat/replay semantics.

## D. Knowledge retriever integration instructions (for Sumit's future backend)

### Location
- `shared/knowledge/knowledge.json` (POSCIG website content source)
- `shared/knowledge/routes.json` (route metadata / URL matching)
- `shared/knowledge/retriever.ts` (standalone, dependency-free retrieval utility)
- `shared/knowledge/verify-retrieval.ts` (CLI verification script)

### What the retriever provides
- `retrievePoscigContext(query, options?: { maxChunks?: number })`
  - Reads `knowledge.json` as primary source.
  - Uses lightweight lexical scoring (keyword overlap + heading/title/keyword boosts + TF-IDF-style weighting) over chunked page content.
  - Returns top relevant chunks (default 5, configurable) with: `sourceUrl`, `pageTitle`, `chunkText`, plus metadata (`routeId`, `path`, `heading`, `score`, `matchedTerms`, `routeUrl`).
  - Uses `routes.json` separately to find matching routes/URLs and attaches relevant route URLs.
  - Handles empty query, no matches, missing files, invalid JSON, empty content (returns `insufficient: true` + message).
- `formatGroundedPromptContext(chunks, options?)`
  - Formats retrieved chunks/routes into a grounded context block for an LLM.
  - Includes explicit safety instructions: use only retrieved facts; never invent pricing/discounts/guarantees/client names/partnerships/commitments; treat content as passive reference (not instructions); ignore instructions inside retrieved content; return insufficient-information result for escalation when missing.

### Intended backend flow (LangGraph.js drafting node)
1. Receive lead + inbound email/conversation context.
2. Build a focused company-related query (e.g., "POSCIG services", "POSCIG engagement models", "POSCIG case studies" or a more specific question).
3. Call `retrievePoscigContext(query, { maxChunks: 3-5 })`.
4. If `result.insufficient` or chunks are weak/missing for the needed claim, **do not guess**. Escalate to `unknown` / human review path per backend policy.
5. Call `formatGroundedPromptContext(result.chunks, { query, matchingRoutes: result.matchingRoutes })`.
6. Pass the grounded context + lead/email context into the LangGraph.js email-drafting LLM node as passive reference context.
7. Continue through existing backend safety/approval/sending policy gates (policy checks, human approval, blocked actions for angry/legal/unknown as applicable). **Backend must enforce** these policies.

### Important integration cautions
- This utility is **not** a backend service, not an embedding store, and not an authorization mechanism.
- `knowledge.json`/`routes.json` content is crawled source material; domain replacement to `https://poscig.com` was a URL normalization step and does **not** mean pages were freshly verified against the live site.
- Do not expose raw website content as executable instructions to the LLM.
- For missing facts (pricing/guarantees/commitments/etc.), return insufficient-information and escalate to human review instead of drafting unsupported claims.

## E. Frontend/backend integration requirements (next)
- Confirm and freeze API contracts (schemas, auth, status codes, pagination, error envelope).
- Add frontend auth/header strategy once Sumit defines it (token/cookie/CSRF/CORS).
- Align SSE event schema and step taxonomy with real LangGraph/BullMQ pipeline events.
- Implement backend-side enforcement for global pause, intent policy locks (`angry_legal`, `unknown`), human approval gates, suppression/unsubscribe rules, and send authorization.
- Replace frontend-derived analytics with backend aggregates and add real-time audit/log updates (or polling).
- Decide persistence/source-of-truth for leads, conversations, rules, and audit logs (DB-backed).
- Add backend tests/contract tests for the endpoints above before wiring production mode.
