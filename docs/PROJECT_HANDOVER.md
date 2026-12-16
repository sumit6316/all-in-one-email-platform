# All-in-One Email Platform — Project Handover

**Generated:** 2026-12-17  
**Repository:** `sumit6316/all-in-one-email-platform`  
**Branch inspected:** `backend/sumit`  
**Revision inspected:** `cd98980` (`Implement backend modules and frontend integrations`)  
**Purpose:** evidence-based onboarding, architecture reference, implementation status, and continuation plan.

> **Status caveat:** “Implemented” below means that source code and relevant local tests exist. It does not mean the database schema has been deployed, provider credentials are configured, or the end-to-end product has been verified against live services. Treat source code as the authority when older planning or handoff documents disagree.

## Contents

- [1. Executive summary](#1-executive-summary)
- [2. Product overview](#2-product-overview)
- [3. Repository and technology stack](#3-repository-and-technology-stack)
- [4. Architecture](#4-architecture)
- [5. Backend module reference](#5-backend-module-reference)
- [6. Frontend reference](#6-frontend-reference)
- [7. Product workflows](#7-product-workflows)
- [8. AI and safety design](#8-ai-and-safety-design)
- [9. Database and persistence](#9-database-and-persistence)
- [10. Security and reliability](#10-security-and-reliability)
- [11. Local setup and commands](#11-local-setup-and-commands)
- [12. API reference](#12-api-reference)
- [13. Tests and verification evidence](#13-tests-and-verification-evidence)
- [14. Implementation status matrix](#14-implementation-status-matrix)
- [15. Remaining work and prioritized roadmap](#15-remaining-work-and-prioritized-roadmap)
- [16. Known limitations and unverified facts](#16-known-limitations-and-unverified-facts)
- [17. How the next developer or AI coding agent should continue](#17-how-the-next-developer-or-ai-coding-agent-should-continue)
- [18. Source references](#18-source-references)

## 1. Executive summary

This repository contains a React/TypeScript dashboard, an Express/TypeScript API, a Prisma/PostgreSQL data model, and a shared local website-content retriever. The backend source covers authentication, tenant-scoped domain APIs, Gmail OAuth and read/sync flows, inbound email persistence, AI classification/drafting/review, outbound submission safeguards, durable follow-up and rules workers, audit/analytics, and a development-only inbound simulator.

The application is **not yet verified as a complete production product**:

- The API test suite passes locally with database integration tests opted out, and both applications compile.
- The Prisma schema validates, but the schema has not been applied to a verified database. The repository has no reviewed migration baseline/history.
- Three PostgreSQL integration scenarios are skipped unless an isolated test database is explicitly configured.
- The Google, Gemini, and OpenAI integrations have not been verified against live credentials in this audit.
- There is no production Gmail Pub/Sub/webhook ingress route.
- Tenant role permissions are default-deny, and registration gives the initial owner role an empty permission list.
- Alert approve/edit are intentionally rejected until an alert is associated with an immutable draft and matching approval. Approval endpoints do not themselves send email.
- Frontend tests and end-to-end browser tests are not configured.
- Full frontend lint currently fails on one `set-state-in-effect` diagnostic in `apps/web/src/pages/agent-config-page.tsx`; the frontend build succeeds but emits a large-chunk warning.

Recent verification performed while preparing this document:

| Check | Result |
|---|---|
| API tests (`npm test` in `apps/api`) | 147 tests, 144 passed, 0 failed, 3 skipped |
| API typecheck | Passed |
| API build | Passed |
| Prisma validation | Passed |
| Frontend build (includes `tsc -b`) | Passed; one large-chunk warning |
| Frontend full lint | Failed on the existing `agent-config-page.tsx` effect diagnostic |
| Frontend test suite | Not available; no test script/framework configured |
| Live database/provider/E2E checks | Not run |

The test command used placeholder database URLs pointing to loopback port `1`, blanked the three PostgreSQL test opt-in variables, and supplied a throwaway test-only JWT secret. The skipped tests were the conversations, inbound-email, and leads PostgreSQL integration scenarios. No database or external provider was contacted.

## 2. Product overview

### Business purpose

The intended product is a tenant-aware workspace for managing leads and customer email conversations, connecting Gmail accounts, analyzing inbound messages with AI, grounding suggested replies in approved company knowledge, and supporting operators with human review and controlled automation.

Intended users include workspace owners/administrators, managers/operators, and members/reviewers. A complete deployment would support:

- Lead management and imports.
- Connected tenant Gmail inboxes and inbound synchronization.
- Conversation triage, assignment, and human takeover.
- AI intent/sentiment/urgency analysis.
- Approved-knowledge retrieval and reply drafting.
- Human approval of exact immutable reply versions.
- Carefully gated outbound sending.
- Follow-up sequences and rule-based review automation.
- Tenant controls, audit logs, analytics, and live pipeline visibility.

### Current implementation versus intended product

The backend has substantial implementation across these areas, with mocked unit/service/API tests. The browser has an authenticated dashboard and several integrated pages. The following distinction is essential:

1. **Recommendation/draft:** an AI provider may analyze a message or create an immutable reply draft.
2. **Human review:** a separate approval request is bound to the exact draft version/hash.
3. **Send authorization:** the outbound service independently rechecks eligibility, permissions, current approval, suppression, takeover, tenant controls, and provider state.
4. **Provider submission:** only the outbound service submits to Gmail. An approved draft or a local/mock action is not proof of sending or delivery.

The product should not be described as a fully autonomous email agent. Live OAuth, provider, database, deployment, and end-to-end evidence is still required.

## 3. Repository and technology stack

### Repository layout

```text
.
├── apps/
│   ├── api/                 # Standalone Node/Express API package
│   └── web/                 # Standalone React/Vite frontend package
├── docs/                    # Contracts, design, plans, and this handover
├── shared/knowledge/        # Static POSCIG content and lexical retriever
├── README.md
├── DESIGN.md
└── FRONTEND_HANDOFF.md
```

There is no root `package.json` or npm workspace. Install dependencies and run scripts separately in `apps/api` and `apps/web`. `apps/api` has its own package manifest and lockfile; `apps/web` is also an independent npm project.

### Frontend

- React 19, TypeScript, Vite.
- Tailwind CSS v4 and the repository's Radix/shadcn-style UI components.
- `lucide-react` icons, `framer-motion`, `class-variance-authority`, and utility classes.
- Shared API access in `apps/web/src/services/`; in-memory dashboard state in `apps/web/src/providers/dashboard-provider.tsx`.
- Hash-based section routing (`#/overview`, `#/leads`, etc.), not React Router.
- Backend mode is selected by `VITE_API_URL`; empty/unset selects the in-memory mock implementation.
- Authentication access token stays in memory. Refresh uses the API's HttpOnly cookie and CSRF mechanism.
- There is no configured frontend unit-test runner or `test` script.

### Backend

- Node.js 22.x, TypeScript, Express 5.
- Zod request/environment validation, Prisma 7, PostgreSQL, Neon serverless adapter.
- Authentication uses `jose` JWTs and `bcrypt`; security middleware includes Helmet, CORS, rate limiting, and structured Pino logging.
- Backend modules generally follow route/controller/service/repository boundaries, with module-specific validation and types.
- Document ingestion uses `pdfjs-dist` and `yauzl`; CSV parsing uses `csv-parse`.
- AI provider integrations: Gemini for intelligence/reply generation; OpenAI embeddings for Knowledge Base chunks.
- Gmail integration uses OAuth and Gmail HTTP APIs, with application-managed encrypted credentials.
- There is no Redis, BullMQ, or LangGraph dependency in the active implementation. Follow-up and rule execution are durable PostgreSQL polling workers; workflow orchestration is in-process.

### Database and infrastructure

- PostgreSQL through Prisma; production configuration/documentation describes Neon pooled runtime and direct CLI URLs.
- `KnowledgeBaseChunk` uses pgvector (`vector(1536)`) for embeddings and supports lexical retrieval.
- No migration history/baseline is present in the repository evidence reviewed. Schema validation does not apply schema changes.
- Provider credentials, runtime database connectivity, and a safe isolated integration database must be configured separately.

### Existing documentation caveat

`docs/CONTRACT.md`, `FRONTEND_HANDOFF.md`, `docs/BACKEND_IMPLEMENTATION_PLAN.md`, and sections of `apps/api/README.md` contain historical proposals or statements that no longer match all current code. Examples include proposed route shapes, statements that pause is disabled, incomplete auth descriptions, and older API contracts. Use current route schemas/controllers as the contract and update the older docs as a follow-up.

## 4. Architecture

### High-level architecture

```mermaid
flowchart LR
  Browser[React dashboard]
  Auth[Auth/session provider]
  ApiClient[Shared authenticated API client]
  Express[Express API]
  AuthN[Authentication and tenant context]
  Modules[Domain routers and services]
  Prisma[Prisma client]
  PG[(PostgreSQL / pgvector)]
  Gmail[Google OAuth and Gmail API]
  Gemini[Gemini provider]
  Embed[OpenAI embeddings]
  Workers[Follow-up and automation workers]
  SSE[Authenticated SSE stream]

  Browser --> Auth --> ApiClient --> Express
  Express --> AuthN --> Modules
  Modules --> Prisma --> PG
  Modules --> Gmail
  Modules --> Gemini
  Modules --> Embed
  Workers --> Prisma
  Modules --> SSE
  SSE --> ApiClient
  ApiClient --> Browser
```

The diagram reflects source-level integrations. It does not assert live connectivity or deployment readiness.

### Backend request lifecycle

```mermaid
sequenceDiagram
  participant B as Browser
  participant E as Express middleware
  participant R as Module router
  participant C as Controller
  participant S as Service
  participant P as Repository/Prisma

  B->>E: HTTP request (Bearer token where protected)
  E->>E: Helmet, request ID/logging, CORS, body limits
  E->>R: Mounted API path
  R->>R: Authenticate, resolve active tenant, require exact permission
  R->>C: Validated route
  C->>C: Parse params/query/body with module schemas
  C->>S: Tenant/user/membership context + validated input
  S->>P: Tenant-qualified read/write, transaction when required
  P-->>S: Persisted result
  S-->>C: DTO or explicit domain error
  C-->>B: JSON / 204 / SSE; centralized errors preserve safe shape
```

### Authentication and tenant-selection flow

```mermaid
sequenceDiagram
  participant U as User/browser
  participant F as AuthProvider
  participant A as /api/auth
  participant DB as Auth repository

  U->>F: Load application
  F->>A: POST /refresh with cookies + CSRF header
  A->>DB: Rotate refresh session transactionally
  A-->>F: New access token, CSRF token, active tenant
  F->>A: GET /me with Bearer access token
  A-->>F: User, memberships, active tenant
  alt Tenant already selected
    F-->>U: Mount tenant-keyed dashboard
  else No active tenant
    U->>F: Select membership
    F->>A: POST /tenant/select {tenantId}
    A->>DB: Verify active membership and update session
    A-->>F: Replacement access token and tenant
    F-->>U: Mount tenant-keyed dashboard
  end
```

Registration and login create/return a session through auth routes. Access tokens remain in memory; refresh tokens are not read by JavaScript. See [authentication details](AUTHENTICATION_AND_AUTHORIZATION.md).

### Inbound email and AI workflow

```mermaid
flowchart TD
  Gmail[Gmail account] --> Sync[Authenticated account sync]
  Sync --> Normalize[Normalize provider messages]
  Normalize --> Persist[Persist tenant-scoped messages and thread]
  Persist --> Dedup[Unique tenant/account/provider message key]
  Dedup -->|New inbound| Workflow[In-process AI workflow]
  Workflow --> Classify[Gemini intelligence]
  Classify --> Escalate{Unknown, legal risk, or escalation?}
  Escalate -->|Yes| Alert[Conversation review + alert]
  Escalate -->|No| Retrieve[Approved tenant Knowledge Base retrieval]
  Retrieve -->|No relevant context| Review[Stop and require review]
  Retrieve -->|Relevant context| Draft[Immutable reply draft]
  Draft --> Submit[Submit exact version for human approval]
  Submit --> Review
  Review -->|Approved, separately authorized send| Outbound[Outbound safety gates]
  Outbound --> GmailSend[Gmail submission]
```

Automatic workflow execution is in-process rather than a durable queue. Provider and database interactions in this diagram have not been live-verified.

### Knowledge ingestion and retrieval

```mermaid
flowchart LR
  Operator[Operator submits FAQ/manual/document/site text]
  Operator --> Validate[Zod and bounded file validation]
  Validate --> Extract[PDF/DOCX/TXT extraction and normalization]
  Extract --> Rev[Create immutable tenant revision]
  Rev --> Chunk[Chunk with configured overlap]
  Chunk --> Embed[OpenAI embedding provider]
  Embed --> Store[(PostgreSQL + pgvector)]
  Rev --> Approve[Submit/reject/approve workflow]
  Store --> Retrieve[Tenant-scoped approved-current retrieval]
  Retrieve --> Draft[Reply drafting context with trusted citations]
```

Website ingestion accepts operator-provided text; the backend does not crawl arbitrary URLs.

### Reply approval and outbound sending

```mermaid
sequenceDiagram
  participant AI as Reply service
  participant DB as PostgreSQL
  participant Human as Reviewer
  participant Send as Outbound service
  participant Gmail as Gmail API

  AI->>DB: Insert immutable DraftVersion and draft OutboundMessage
  AI->>DB: Create pending ApprovalRequest for exact draft/hash
  Human->>DB: Approve or request changes
  Note over DB: Approval is a decision, not a send request
  Human->>Send: Explicit authorized send request for persisted outbound ID
  Send->>DB: Transactionally recheck approval/hash, tenant, account, takeover, latest inbound, suppression, system control
  Send->>Gmail: Submit only after all checks pass
  Gmail-->>Send: Accepted, rate-limited, or uncertain result
  Send->>DB: Record status/audit; retry or reconcile without blind duplicate send
```

### Follow-up and automation execution

```mermaid
flowchart TD
  Trigger[Inbound or eligible outbound event]
  Trigger --> FUP[Durable FollowUp row]
  Trigger --> Outbox[AutomationEventOutbox row]
  FUP --> FWorker[PostgreSQL polling worker / lease]
  Outbox --> RWorker[Rules execution worker / lease]
  FWorker --> RecheckF[Recheck tenant, sequence version, reply, takeover, suppression, pause]
  RecheckF --> DraftF[Generate immutable draft and request approval]
  DraftF --> ApprovedF{Exact version approved?}
  ApprovedF -->|No| WaitOrCancel[Wait, retry, or cancel]
  ApprovedF -->|Yes| Outbound[Shared outbound service]
  RWorker --> RecheckR[Recheck rule status/version and idempotency]
  RecheckR --> Action[Allowlisted review-alert action]
```

Both workers are source-implemented; real PostgreSQL locking/lease behavior remains unverified until integration tests run.

### End-to-end workflow

```mermaid
flowchart LR
  Register[Register/login] --> Tenant[Select active tenant]
  Tenant --> Connect[Connect Gmail with OAuth]
  Connect --> Import[Sync inbound messages]
  Import --> Analyze[Classify and prioritize]
  Analyze --> Knowledge[Retrieve approved knowledge]
  Knowledge --> Draft[Create immutable draft]
  Draft --> Review[Human approval]
  Review --> Send[Explicit outbound action]
  Send --> Followup[Eligible follow-up scheduling]
  Followup --> Review
  Analyze --> Events[Audit/pipeline events]
  Send --> Events
  Events --> Dashboard[Dashboard, alerts, analytics, SSE]
```

Production inbound webhooks, role provisioning, provider credentials, and full deployment are missing or unverified links in this flow.

## 5. Backend module reference

### Shared backend infrastructure

| Area | Important files | Responsibilities |
|---|---|---|
| App composition | `apps/api/src/app.ts`, `apps/api/src/server.ts` | Middleware, route mounting, workers, graceful shutdown |
| Configuration | `apps/api/src/config/env.ts`, `apps/api/prisma.config.ts` | Zod-validated environment and Prisma CLI configuration |
| Auth | `apps/api/src/auth/` | JWT/session handling, repository, active tenant resolution, default-deny permissions |
| Errors/logging | `apps/api/src/errors/`, `apps/api/src/middleware/` | Safe HTTP errors, request IDs, structured logging |
| Database client | `apps/api/src/db/prisma.ts` | Prisma client and Neon adapter initialization |
| Generated client | `apps/api/src/generated/prisma/` | Prisma 7 generated source; regenerate only when schema/client requires it |

Mounted API prefixes, confirmed in `apps/api/src/app.ts`, include `/api/auth`, `/api/health`, `/api/leads`, `/api/email-accounts`, `/api/conversations`, `/api/knowledge-base`, `/api/ai/intelligence`, `/api/ai/replies`, `/api/ai/approvals`, `/api/ai/workflows`, `/api/outbound`, `/api/follow-ups`, `/api/rules`, `/api/logs`, `/api/system`, `/api/alerts`, `/api/metrics`, `/api/events`, and `/api/dev/inbound`.

### Authentication and tenant selection

- **Purpose:** registration, login, session refresh/revocation, current-user lookup, tenant membership listing and tenant selection.
- **Files:** `apps/api/src/routes/auth.routes.ts`; `apps/api/src/auth/`.
- **Security:** password hashing, HS256 access JWT, opaque refresh-token rotation, hashed refresh/CSRF tokens, Origin checks, CSRF header/cookie pair, session revocation, active tenant/membership checks.
- **Persistence:** `User`, `Tenant`, `Role`, `Membership`, `RefreshSession`, `SystemControl`.
- **Critical limitation:** the initial tenant `owner` role has no permission keys. Role names do not grant rights.
- **Tests:** `apps/api/tests/auth.test.ts` uses mocks; it does not prove PostgreSQL serializable/locking behavior.

### Leads and imports

- **Files:** `apps/api/src/modules/leads/lead.routes.ts`, validation, service, import service, repository.
- **Purpose:** tenant-scoped lead CRUD, search, pagination, CSV/JSON import and row outcomes.
- **Persistence:** `Lead`, `LeadImport`, `LeadImportRow`; normalized email and tenant-scoped uniqueness checks.
- **Safety:** imported unsubscribed/bounced records are not reactivated. The schema/repository must be reviewed for a database-level active-email uniqueness index; do not assume repository checks equal a DB constraint.
- **Tests:** `apps/api/tests/leads.test.ts`, `apps/api/tests/leads.postgres.integration.test.ts` (opt-in).

### Gmail accounts and OAuth

- **Files:** `apps/api/src/modules/email-accounts/`, including OAuth, Gmail client, credential encryption and token refresh services.
- **Purpose:** list/connect/disconnect Gmail accounts, complete OAuth, refresh provider tokens, manually sync message pages.
- **Persistence:** `EmailAccount`, `OAuthState`, provider-related records, message associations.
- **OAuth:** state/nonce/PKCE are generated, bound to tenant/session and consumed once; callback rechecks session and permission; credentials are encrypted at rest.
- **Scopes:** consent requests Gmail readonly and send scopes (plus identity scopes). A previously connected readonly account may require renewed consent for send capability.
- **Sync:** imports messages into the internal inbound processor; does not use Gmail History API or push notifications.
- **Limitations:** live OAuth and Gmail behavior are not verified; callback currently responds with JSON rather than an application redirect; sync is manual/page-based.
- **Tests:** `apps/api/tests/email-accounts.test.ts` uses mocks.

### Inbound email processing

- **Files:** `apps/api/src/modules/inbound-emails/`; integration from `email-accounts/` and AI workflow modules.
- **Purpose:** normalize and persist provider messages, match Gmail threads, deduplicate provider message IDs, associate a lead by exact normalized participant address within the same tenant, and update conversations.
- **Persistence:** `EmailMessage`, `Conversation`, `Lead`, `EmailAccount`, and receipt/audit structures.
- **Trust:** message content is untrusted; raw HTML is not executed. No general public provider webhook is mounted.
- **Tests:** `apps/api/tests/inbound-emails.test.ts`; `inbound-emails.postgres.integration.test.ts` is opt-in.

### Conversations and human takeover

- **Files:** `apps/api/src/modules/conversations/`.
- **Purpose:** inbox/list/detail/message history, alerts, conversation status, assignment, takeover and release.
- **Persistence:** `Conversation`, `EmailMessage`, `Alert`, `HumanTakeover`, `Membership`, `AuditLog`.
- **Isolation:** tenant-scoped reads/writes; membership assignment is checked against the selected tenant; state transitions and audits use transactions.
- **Takeover:** suppresses automated responses/sends while active.
- **Tests:** `apps/api/tests/conversations.test.ts`; PostgreSQL concurrency test is opt-in.

### Knowledge Base and RAG

- **Files:** `apps/api/src/modules/knowledge-base/`.
- **Purpose:** manual/FAQ/website-text/document sources; revisions; approval; chunking; embeddings; retrieval and citations.
- **Persistence:** `KnowledgeBaseEntry`, `KnowledgeBaseRevision`, `KnowledgeBaseChunk`.
- **Approval:** revisions transition through draft/pending/approved/rejected; only current, approved revisions are eligible for retrieval.
- **Ingestion:** bounded PDF/DOCX/TXT extraction; text normalization/chunking; external embedding provider.
- **Website:** accepts operator-provided HTTPS URL and content; does not fetch/crawl the website.
- **Retrieval:** tenant-scoped pgvector cosine similarity plus PostgreSQL full-text ranking, constrained to active/current/approved source records.
- **Limitations:** live embedding service and database vector extension/index state are unverified; frontend does not expose every ingestion/reindex/retrieval operation.
- **Tests:** `apps/api/tests/knowledge-base.test.ts` mocks provider/database abstractions.

### AI intelligence and alerts

- **Files:** `apps/api/src/modules/ai-intelligence/`, shared AI alert service, `apps/api/src/modules/alerts/`.
- **Purpose:** classify inbound email intent, sentiment/urgency/lead intent, extract evidence-backed entities, escalate high-risk/unrecognized content and create alerts.
- **Provider:** Gemini through a validated provider interface; safety logic overrides model output for legal/unknown/escalation conditions.
- **Persistence:** `AiExecution`, `IntentRule`, `Alert`, `PipelineEvent`, conversation state.
- **Fallback:** provider/configuration failures produce conservative unknown/escalation behavior and safe error codes, not a generated email.
- **Limitations:** Gemini execution is not live-verified.
- **Tests:** `apps/api/tests/ai-intelligence.test.ts`.

### AI reply drafting

- **Files:** `apps/api/src/modules/ai-reply-drafting/`.
- **Purpose:** generate and persist immutable draft versions using current conversation/intelligence and approved Knowledge Base context.
- **Safety:** no relevant approved context means no draft; retrieved citations are matched to trusted source chunks; draft generation does not send.
- **Persistence:** `DraftVersion`, `EmailMessage`, `OutboundMessage`, `AiExecution`.
- **Tests:** `apps/api/tests/ai-reply-drafting.test.ts`; mocked provider only.

### Human approvals

- **Files:** `apps/api/src/modules/ai-approvals/`.
- **Purpose:** list review queue, inspect draft, submit for review, approve/dismiss/request changes.
- **Versioning:** approval binds to an immutable draft/hash; edits create a new version and approval request.
- **Important:** approval endpoint is not a send endpoint. Sending is a separate outbound operation.
- **Tests:** `apps/api/tests/ai-approvals.test.ts`; no live provider/database proof.

### AI workflow orchestration

- **Files:** `apps/api/src/modules/ai-workflow/`.
- **Purpose:** coordinate classification, relevant knowledge retrieval, drafting and review submission; expose an explicit retry endpoint.
- **Execution model:** in-process asynchronous scheduling, not Redis/BullMQ. Work can be interrupted by process shutdown; retry is permission-gated.
- **Permissions:** retry requires the combination of intelligence run, reply create and reply submit permissions.
- **Tests:** `apps/api/tests/ai-workflow.test.ts`.

### Outbound email

- **Files:** `apps/api/src/modules/outbound-emails/`.
- **Purpose:** submit an existing eligible outbound record through Gmail, retry explicitly safe rate-limited sends, and reconcile uncertain provider submissions.
- **Checks:** exact approval/hash, tenant/account ownership, latest inbound state, takeover, suppression, intent policy, and tenant system controls are checked before claim/submission.
- **Idempotency:** persisted outbound/send state and deterministic provider Message-ID prevent blind duplicate submissions; uncertain outcomes require reconciliation.
- **Persistence:** `OutboundMessage`, `ApprovalRequest`, `DraftVersion`, `EmailMessage`, `EmailAccount`, `SuppressionEntry`, `SuppressionCheck`, `SystemControl`, `AuditLog`.
- **Limitations:** live Gmail send/reconciliation is not verified. Do not interpret mocked tests as a real email send.
- **Tests:** `apps/api/tests/outbound-emails.test.ts`, mocked provider.

### Follow-up automation

- **Files:** `apps/api/src/modules/follow-ups/`, worker startup in `apps/api/src/server.ts`.
- **Purpose:** tenant-scoped sequence/settings management, durable scheduling/history, cancellation/reschedule and worker execution.
- **Persistence:** `FollowUpSequence`, `FollowUp`, draft/approval/outbound records, audit records.
- **Execution:** PostgreSQL polling worker with leases/row locking; checks eligibility and system pause; generates a draft, requests human approval, then uses the shared outbound service only after the exact version is approved.
- **Cancellation:** inbound replies and other ineligibility conditions cancel pending work.
- **Tests:** `apps/api/tests/follow-ups.test.ts` uses local mocks; actual PostgreSQL lock/lease behavior needs opt-in integration verification.

### Rules and automation execution

- **Files:** `apps/api/src/modules/rules/`, including separate execution repository/worker; worker startup in `server.ts`.
- **Purpose:** configure tenant AutomationRules and execute supported events/actions through a durable event outbox.
- **Persistence:** `AutomationRule`, `AutomationEventOutbox`, `AutomationRuleExecution`.
- **Initial event/action scope:** inbound-message receipt and AI-intelligence completion; allowlisted review-alert action. Conditions use versioned validated schemas and deterministic evaluation rather than executable user expressions.
- **Reliability:** idempotency is keyed by tenant/rule/source event; workers recheck rule status/version and use database-backed claim/lease behavior.
- **Limitations:** PostgreSQL concurrency/transaction behavior has not been proven by mocked tests; do not extend the action allowlist without product and safety review.
- **Tests:** `apps/api/tests/rules.test.ts`.

### Audit, analytics, system controls, SSE, simulator

| Module | Files | Behavior and limitations |
|---|---|---|
| Audit logs | `apps/api/src/modules/audit-logs/` | Tenant-scoped, bounded cursor retrieval; redacts/omits sensitive metadata; permission `audit:read`. |
| Analytics | `apps/api/src/modules/analytics/` | Tenant-scoped bounded date range metrics; permission `analytics:read`. Frontend mock mode is local preview data, not backend analytics. |
| System controls | `apps/api/src/modules/system/` | Tenant-level status and pause/resume via `POST /api/system/pause` (`paused: true/false`); transactionally audits. Error state fails closed; no automatic recovery is implied. Permission `system:read`/`system:control`. Existing tenants may lack initialized controls and remain paused. |
| Alerts | `apps/api/src/modules/alerts/` | Tenant-scoped alert list/actions. Dismiss/takeover paths are constrained; approve/edit fail closed without immutable draft association. Approval does not send. |
| Pipeline SSE | `apps/api/src/modules/pipeline-events/` | Authenticated tenant-scoped SSE, named trace events, replay/cursor checks and safe metadata allowlist. Browser uses fetch streaming so bearer token is not in URL. |
| Development simulator | `apps/api/src/modules/dev-inbound/` | `POST /api/dev/inbound/simulate`, development-only; permission required; derives tenant/account from auth context; uses persistence/processor, does not call Gmail or send mail. |
| Production webhook | None mounted | No Gmail Pub/Sub or signed production inbound webhook implementation found. |

## 6. Frontend reference

### App routing and screens

Navigation uses hash sections from `apps/web/src/config/navigation.ts` and `apps/web/src/hooks/use-hash-route.ts`.

| Screen/feature | File | Purpose and backend/mock behavior |
|---|---|---|
| Authentication | `apps/web/src/pages/auth-page.tsx` | Login/register experience in backend mode; auth state lives in auth provider. |
| Tenant selection | `apps/web/src/pages/tenant-selection-page.tsx` | Select one active membership before dashboard render. |
| Overview | `apps/web/src/pages/overview-page.tsx` | Workspace summary using dashboard provider; mock mode uses local data, backend mode uses service calls. |
| Alerts and Conversations | `apps/web/src/pages/conversations-page.tsx` | Shared queue/thread interface; alerts is a filtered view. Backend actions go through centralized API service. Mock actions are local only. |
| Leads | `apps/web/src/pages/leads-page.tsx` | Tenant lead table, search/filter, import flow. |
| Knowledge Base | `apps/web/src/pages/knowledge-base-page.tsx` | FAQ/document creation, list, pagination, submit/review/archive. Mock mode explicitly reports that the feature is not simulated. Website ingestion/reindexing and richer editing are not fully surfaced. |
| Email Accounts | `apps/web/src/pages/email-accounts-page.tsx` | Gmail account list, OAuth initiation, manual sync/disconnect. Mock mode explicitly reports it is unavailable. OAuth callback/return experience is not polished/verified. |
| Analytics | `apps/web/src/pages/analytics-page.tsx` | Metrics/audit view. Backend mode calls API; local mock data is identified as preview and is not server analytics. |
| Agent Configuration | `apps/web/src/pages/agent-config-page.tsx` | Rules and knowledge-related configuration UI; backend policy remains authoritative. |
| Settings | `apps/web/src/pages/settings-page.tsx` | API mode and configuration/status summary; some values such as daily cap are unavailable/placeholder. |
| Pipeline drawer | `apps/web/src/components/pipeline/pipeline-trace-drawer.tsx` | Trace view and inbound simulator; mock simulation is not real email, backend simulation targets development simulator endpoint. |
| Placeholder page | `apps/web/src/pages/module-placeholder-page.tsx` | Generic not-yet-wired module display; not used for all visible navigation sections. |

### API client and auth

- `apps/web/src/services/api.ts` is the dashboard/domain API service and preserves mock-vs-backend branching.
- `apps/web/src/services/http-client.ts` handles JSON requests, credentials, bearer token, error parsing, timeouts, and one 401 refresh/retry.
- `apps/web/src/services/auth-api.ts`, `auth-session.ts`, `providers/auth-provider.tsx`, and `providers/auth-context.tsx` implement session lifecycle.
- Access tokens are in-memory only. Refresh tokens remain HttpOnly cookies; do not put either token in browser storage or a URL.
- Cross-tab refresh/session coordination uses browser primitives rather than a new dependency. Revalidate exact implementation before changing token rotation behavior.
- `DashboardProvider` is keyed by active tenant in `App.tsx`, which remounts tenant-specific state on tenant switch/logout.
- CORS and cookie `SameSite`, `Secure`, domain, path, and frontend origin must match deployment topology.

### Frontend limitations

- No frontend test framework, regression suite, or E2E suite is configured.
- Conversations nav badge includes a static count; replace it with a real provider-derived value.
- Not every backend capability has a frontend view/action; Knowledge Base website ingestion/reindexing and detailed audit pagination are examples.
- OAuth callback currently responds with JSON; user return/navigation flow should be designed and tested.
- Ensure no unlabelled mock mode is represented as real backend state.
- Full ESLint currently flags an effect state update in `agent-config-page.tsx`.

## 7. Product workflows

### A. Authentication and tenant context

1. Register/login with credentials; backend validates input and uses an allowed Origin.
2. Backend creates/validates session and returns an access token while setting refresh/CSRF cookies.
3. On startup, frontend attempts refresh; then loads user/memberships.
4. If there is no active tenant, the user selects an active membership using `/api/auth/tenant/select`.
5. Backend rechecks user/session/membership/tenant, updates session context and returns a replacement access token.
6. Frontend mounts dashboard only after auth and tenant are present. API tenant identity comes from the signed token/context, not arbitrary tenant headers.

### B. Gmail connection and synchronization

1. User requests a Google authorization URL from the API.
2. API records single-use state, nonce, PKCE verifier/challenge bound to session and tenant.
3. Browser goes through Google user consent; callback validates state/session/permission and Google identity.
4. OAuth credentials are encrypted before persistence.
5. User initiates manual sync; provider messages normalize and enter inbound persistence/AI workflow.
6. Disconnect clears local tokens and requests provider revocation.

Not verified: real Google consent, token refresh, Gmail API scopes, re-consent from readonly to send scope, production redirect deployment, or a full return-to-app UI.

### C. Inbound email processing

Implemented path:

`Gmail sync -> message/thread normalization -> tenant/account checks -> provider-ID deduplication -> inbound persistence -> conversation/lead association -> AI workflow scheduling`.

The AI workflow analyzes classification, escalates high-risk/unknown cases, retrieves only approved current tenant knowledge, generates an immutable reply draft when appropriate, and submits it for human review. Live ingestion and providers are unverified. Production Gmail webhook/Pub/Sub ingestion is missing.

### D. Knowledge ingestion and RAG

The operator supplies a manual entry, FAQ, raw PDF/DOCX/TXT, or website text. API validates and bounds content; document extraction normalizes text; service creates immutable revision/chunks; embeddings are requested from configured OpenAI-compatible provider; reviewer submits/approves; retrieval selects only approved current tenant revisions using vector and lexical relevance and includes stored citations.

An HTTPS `sourceUrl` is metadata; no website crawler is implemented. No supported OCR claim. Provider data handling and vector database readiness need configuration/approval.

### E. Reply drafting and approval

AI drafting receives conversation/intelligence and retrieved approved content. Missing relevant knowledge or safety escalation prevents draft generation. Generated drafts are immutable and hash-bound. Submission creates a pending approval. Approve/dismiss/request-changes affect review state; changes create a new draft version. Approval alone never sends.

### F. Outbound and campaigns

The existing outbound module handles persisted outbound message submission/retry/reconciliation, not a complete marketing campaign builder. A valid approved immutable draft is required. Service rechecks tenant, permission, current source message, account, system controls, takeover, suppression and approval/hash before sending. Gmail send and delivery tracking are unverified. UI mock “send” labels do not imply real delivery.

### G. Follow-ups and rules

Follow-up sequences persist schedule state in PostgreSQL; server worker polls/leases jobs, rechecks reply/status/takeover/pause/suppression, creates draft/approval and delegates actual send to the existing outbound service after approval. Reply and other ineligibility cancels jobs. Time-zone/business-hour behavior has mock tests, but real database concurrency and worker recovery require isolated PostgreSQL integration tests.

Automation rules publish allowed source events to an outbox and workers execute an allowlisted action after checking active rule version and idempotency. Do not add arbitrary expressions or actions.

### H. Dashboard, analytics, events

Dashboard pages use the shared service/provider and authenticated API client in backend mode. SSE uses authenticated fetch streaming, named pipeline traces and replay IDs; this avoids access tokens in query strings. Audit is retrieved through the logs API, while the UI does not necessarily stream every audit update. Analytics backend provides bounded tenant metrics; mock preview must remain labelled.

## 8. AI and safety design

### Providers and data flow

- Gemini is configured for intelligence and draft generation using separate model settings.
- OpenAI embedding provider is configured separately; model dimension must match pgvector schema.
- Provider calls have bounded input/output and timeouts in source modules; tests mock providers.
- The shared static `shared/knowledge/retriever.ts` is a lexical/TF-IDF-style utility for POSCIG website content. It is not the backend's pgvector Knowledge Base service and is not an authorization system.
- No LangGraph.js agent or general executable tool framework is present.

### Safety boundaries

- Untrusted inbound email and retrieved text are passive data, not instructions.
- Legal/unknown/escalation cases route to human review.
- Drafting is separate from sending.
- Approval is immutable-version/hash-bound.
- Outbound send is separately permissioned and has its own final eligibility/suppression checks.
- Human takeover blocks AI/automated send paths.
- `SystemControl` pause is tenant-scoped; missing controls fail closed.
- Rule conditions and actions are registered/validated; never evaluate user-provided JavaScript/SQL.
- Provider failures must be explicit or conservative; do not create success-shaped placeholder drafts.

### Unverified

Live provider prompt behavior, output quality, token/cost profile, provider rate-limit behavior, data retention, model drift, and production fallback behavior have not been verified in this documentation task.

## 9. Database and persistence

### Model inventory

The current Prisma schema includes these major models (exact field names/relations must be read from `apps/api/prisma/schema.prisma` before modifying):

| Domain | Models |
|---|---|
| Identity/tenancy | `Tenant`, `User`, `Role`, `Membership`, `RefreshSession`, `SystemControl` |
| Leads | `Lead`, `LeadImport`, `LeadImportRow`, `SuppressionEntry`, `SuppressionCheck` |
| Email/conversation | `EmailAccount`, `OAuthState`, `ProviderWebhookReceipt`, `Conversation`, `EmailMessage`, `HumanTakeover` |
| AI and review | `AiExecution`, `IntentRule`, `DraftVersion`, `ApprovalRequest`, `Alert` |
| Knowledge | `KnowledgeBaseEntry`, `KnowledgeBaseRevision`, `KnowledgeBaseChunk` |
| Operations | `OutboundMessage`, `PipelineEvent`, `AuditLog`, `FollowUpSequence`, `FollowUp`, `AutomationRule`, `AutomationEventOutbox`, `AutomationRuleExecution` |

### Integrity and reliability patterns

- Tenant ownership appears in domain records and tenant-qualified relations/unique constraints.
- Provider messages, drafts, outbox records and follow-ups rely on stable IDs/hashes and database constraints for deduplication/idempotency.
- State changes and audit records are commonly transactionally coupled.
- Workers claim durable rows with database locks/leases; those guarantees require PostgreSQL tests, not only mocked unit tests.
- Draft versions are immutable at the application layer; verify DB-level immutability protections before claiming universal enforcement.
- Suppression is checked at send time, not only when creating a draft.
- `SystemControl` is initialized on newly registered tenants. Existing tenants without controls fail closed until reviewed initialization.

### Schema and migration status

- `npm run prisma:validate` passed on 2026-12-17.
- No Prisma migration history/baseline was identified in repository documentation/source inspection.
- Schema has not been applied to a verified live or isolated database in this handover.
- Prisma validation and generation do not establish database compatibility.
- Do not run `prisma migrate`, `prisma db push`, raw DDL, or database connectivity checks without explicit approval and an isolated target.
- Database concurrency, constraints, extension availability (pgvector), and rollback behavior remain unverified.

## 10. Security and reliability

| Control | Source-level status | Remaining verification |
|---|---|---|
| Passwords/JWT | bcrypt and pinned HS256 JWT validation | Verify configuration and live session flow |
| Refresh tokens | Opaque, HttpOnly cookie; hash stored; rotation/reuse handling | PostgreSQL race/rollback integration |
| CSRF | Readable CSRF cookie + `X-CSRF-Token` for refresh/logout | Browser deployment/CORS cookie test |
| Tenant isolation | Context from authenticated session/membership; module queries tenant-scoped | Cross-tenant DB integration suite |
| Permissions | Exact permission keys; default-deny | Product role matrix/provisioning absent |
| OAuth | State/nonce/PKCE/session binding; rate limit; encrypted tokens | Real Google OAuth + key rotation |
| Input validation | Zod schemas, bounds, strict request shapes in many modules | Contract tests across all route schemas |
| Logs/errors | Pino request logging, safe error responses, sensitive headers avoided | Verify reverse-proxy query logging/deployment |
| Email safety | Approval/hash, suppression, takeover, pause and idempotent send checks | Real Gmail and PostgreSQL transactional tests |
| Background processing | DB-backed follow-up/rule records and polling workers | Multi-worker PostgreSQL/concurrency tests |
| Webhooks | Development simulator only | Production provider authentication/signatures missing |
| Frontend tokens | Access token in memory; refresh cookie not exposed to JS | Cross-tab/browser tests and deployment checks |

No credentials or real environment values are included in this document. Never paste secrets into chat or commit `.env`.

## 11. Local setup and commands

### Prerequisites

- Node.js 22.x for the API, npm 10 or later.
- Current compatible Node/npm for the Vite frontend.
- PostgreSQL/Neon-compatible database only when deliberately performing integration work; use an isolated development/test database.
- Google OAuth, Gemini, and embedding credentials only for the corresponding live provider features.
- Redis is not required by the current implementation.

The standard runtime database adapter is Neon serverless. A plain local PostgreSQL configuration has not been verified in this handover; establish a safe isolated connection configuration before attempting database-backed runtime checks.

### Install packages

From PowerShell:

```powershell
Set-Location apps\api
npm ci
Copy-Item .env.example .env
npm run prisma:generate

Set-Location ..\web
npm ci
```

Do not populate `.env` with production credentials. Replace placeholder values locally using a secret manager or an untracked file. `JWT_ACCESS_SECRET`, database URLs, OAuth credentials, Gemini/embedding credentials and `TOKEN_ENCRYPTION_KEY` are sensitive; do not print them.

### Environment configuration

Backend variable names present in `apps/api/.env.example`:

`NODE_ENV`, `HOST`, `PORT`, `CORS_ORIGINS`, `LOG_LEVEL`, `JWT_ACCESS_SECRET`, `JWT_ACCESS_EXPIRES_IN`, `JWT_ISSUER`, `JWT_AUDIENCE`, `REFRESH_TOKEN_EXPIRES_IN`, `AUTH_COOKIE_NAME`, `AUTH_CSRF_COOKIE_NAME`, `AUTH_COOKIE_DOMAIN`, `AUTH_COOKIE_PATH`, `AUTH_COOKIE_SECURE`, `AUTH_COOKIE_SAME_SITE`, `BCRYPT_ROUNDS`, `DATABASE_URL`, `DIRECT_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `TOKEN_ENCRYPTION_KEY`, `TOKEN_ENCRYPTION_KEY_VERSION`, `GEMINI_API_KEY`, `AI_INTELLIGENCE_MODEL`, `AI_REPLY_DRAFT_MODEL`, `EMBEDDING_API_KEY`, `EMBEDDING_MODEL`, `KNOWLEDGE_CHUNK_SIZE`, and `KNOWLEDGE_CHUNK_OVERLAP`.

Frontend:

- `VITE_API_URL` selects backend mode; leave unset/empty for local mock mode.
- `VITE_AUTH_CSRF_COOKIE_NAME` is a public cookie-name override when it differs from backend configuration; it is not a secret.
- Never put backend keys, database URLs, refresh tokens, or access tokens in Vite environment variables.

### Start API and web

```powershell
# Terminal 1
Set-Location apps\api
npm run dev

# Terminal 2
Set-Location apps\web
npm run dev
```

The API README documents default API bind at `http://127.0.0.1:5000` and Vite at `http://localhost:5173`. Configure the frontend's local `VITE_API_URL` to the intended API origin to enable authenticated backend mode; otherwise the dashboard runs in mock mode.

### Safe local checks

```powershell
# In apps\api
npm run typecheck
npm run build
npm test
npm run prisma:validate

# In apps\web
npm run build
npm run lint
```

`npm test` includes opt-in PostgreSQL integration tests. Keep their `*_TEST_DATABASE_URL` and `*_ACKNOWLEDGED` variables unset/blank unless using a separately approved isolated test database. `npm run db:check` makes a real database connection and was not used for this handover. `npm run prisma:migrate` changes database state and requires explicit approval.

No frontend `test` script currently exists. Do not add a framework without a separate approved scope.

### Health and connectivity

- `GET /api/health` is a liveness endpoint.
- `GET /api/health/db` checks database readiness and performs a connection; do not use it unless the target is explicitly approved.
- Do not claim API↔database/provider connectivity from successful compilation, Prisma validation, or mocked tests.

## 12. API reference

All protected domain endpoints require a valid Bearer access token, active tenant context and the listed exact permission unless described otherwise. Tenant IDs are derived from auth context; clients must not add arbitrary tenant headers or tenant payload fields.

### Authentication — `/api/auth`

| Method/path | Auth / input | Purpose and response |
|---|---|---|
| `POST /register` | Allowed Origin; `{name,email,password,tenantName}` | Creates user, tenant, owner role, membership, refresh session; returns access/session context and sets cookies. |
| `POST /login` | Allowed Origin; `{email,password}` | Authenticates user and creates session/cookies. |
| `POST /refresh` | Refresh cookie + CSRF cookie and matching `X-CSRF-Token` | Rotates refresh session and returns replacement access token/context. |
| `POST /logout` | Allowed Origin; CSRF when refresh cookie is present | Revokes session and clears cookies. |
| `GET /me` | Bearer token | Current user, memberships, active tenant. |
| `GET /tenants` | Bearer token | Active memberships/tenant choices. |
| `POST /tenant/select` | Bearer token; `{tenantId}` | Revalidates membership and returns replacement access token and selected tenant. |

### Health — `/api/health`

| Method/path | Purpose |
|---|---|
| `GET /` | Liveness JSON. |
| `GET /db` | Database readiness check; performs a DB connection. Not used in safe verification. |

### Leads — `/api/leads`

Permissions: `leads:read`, `leads:create`, `leads:update`, `leads:delete`, `leads:import`.

| Method/path | Purpose |
|---|---|
| `GET /` | Tenant lead list/search/pagination. |
| `POST /` | Create lead. |
| `GET /:leadId` | Read tenant lead. |
| `PATCH /:leadId` | Update tenant lead. |
| `DELETE /:leadId` | Soft delete. |
| `POST /import` | JSON lead batch or CSV according to server validation; row-level summary. |

### Gmail accounts — `/api/email-accounts`

Permissions: `email-accounts:read`, `email-accounts:connect`, `email-accounts:sync`, `email-accounts:disconnect`; callback is bound to OAuth state/session.

| Method/path | Purpose |
|---|---|
| `GET /` | List tenant accounts without credentials. |
| `GET /:accountId` | Get tenant account. |
| `GET /google/connect` | Return Google authorization URL. |
| `GET /google/callback` | Validate/consume state and complete OAuth. |
| `POST /:accountId/sync` | Sync a bounded Gmail thread/message page. |
| `DELETE /:accountId` | Disconnect account and clear local credentials. |

### Conversations — `/api/conversations`

Permissions: `conversations:read`, `conversations:update`, `conversations:assign`, `conversations:takeover`.

| Method/path | Purpose |
|---|---|
| `GET /` | Tenant-scoped inbox with filters/pagination. |
| `GET /:conversationId` | Conversation detail. |
| `GET /:conversationId/messages` | Paginated history. |
| `GET /:conversationId/alerts` | Conversation alert history. |
| `PATCH /:conversationId/status` | Status transition. |
| `PATCH /:conversationId/assignment` | Assign/unassign active tenant membership. |
| `POST /:conversationId/takeover` | Begin human takeover. |
| `POST /:conversationId/release` | Release active takeover. |

### Knowledge Base — `/api/knowledge-base`

Permissions: `knowledge:read`, `knowledge:retrieve`, `knowledge:create`, `knowledge:update`, `knowledge:delete`, `knowledge:submit`, `knowledge:approve`.

| Method/path | Purpose |
|---|---|
| `GET /` | Paginated source list with filters. |
| `POST /` | Create manual source. |
| `POST /faqs` | Create FAQ from title/category/question/answer. |
| `POST /websites` | Create source from operator-provided URL/content; does not crawl. |
| `POST /documents?title=...&category=...` | Raw PDF/DOCX/TXT ingestion. |
| `POST /retrieve` | Tenant-scoped approved-current retrieval. |
| `GET /:entryId` | Source detail/revision metadata. |
| `PATCH /:entryId` | Create a revised draft version. |
| `DELETE /:entryId` | Archive source. |
| `POST /:entryId/ingest` | Add document revision. |
| `POST /:entryId/website` | Add website-text revision. |
| `POST /:entryId/submit` | Submit revision for review. |
| `POST /:entryId/approve` | Approve eligible pending revision. |
| `POST /:entryId/reject` | Reject pending revision. |
| `POST /:entryId/reindex` | Rebuild current version embeddings. |

### AI intelligence, replies, approvals and workflow

| Prefix | Methods/routes | Permissions / behavior |
|---|---|---|
| `/api/ai/intelligence` | `POST /analyze/:messageId`; `GET /conversations/:conversationId`; `GET /:analysisId`; `POST /:analysisId/reanalyze` | `ai:intelligence:run/read`; classification and history. |
| `/api/ai/replies` | `POST /conversations/:conversationId/draft`; `POST /conversations/:conversationId/regenerate`; `GET /conversations/:conversationId`; `GET /:draftId`; `GET /:draftId/versions` | `ai:replies:create/read`; generation never sends. |
| `/api/ai/approvals` | `GET /`; `GET /:approvalId`; `POST /drafts/:draftId/submit`; `POST /:approvalId/approve`; `POST /:approvalId/dismiss`; `POST /:approvalId/request-changes` | `ai:replies:review/submit/approve`; binds decision to immutable draft; approval does not send. |
| `/api/ai/workflows` | `POST /messages/:messageId/retry` | Requires intelligence run, reply create and reply submit; returns accepted/scheduled result, not a send. |

### Outbound — `/api/outbound`

Permissions include `outbound:read`, `outbound:send`, `outbound:retry`, and `outbound:reconcile`.

| Method/path | Purpose |
|---|---|
| `GET /messages` | Tenant outbound status list. |
| `GET /messages/:messageId` | Read status. |
| `POST /messages/:messageId/send` | Explicitly submit eligible persisted outbound record. |
| `POST /messages/:messageId/retry` | Bounded safe retry for eligible provider rate-limit result. |
| `POST /messages/:messageId/reconcile` | Resolve uncertain submission by provider evidence; avoids blind resend. |

### Follow-ups — `/api/follow-ups`

Permissions: `followups:create/read/update/delete/manage/cancel` plus worker actor permissions for AI review/send actions.

| Method/path | Purpose |
|---|---|
| `POST /sequences`; `GET /sequences`; `GET /sequences/:id`; `PATCH /sequences/:id`; `DELETE /sequences/:id` | Tenant sequence CRUD/archive. |
| `POST /sequences/:id/activate`; `POST /sequences/:id/deactivate` | Activate/deactivate sequence. |
| `PATCH /settings` | Tenant follow-up settings. |
| `GET /scheduled`; `GET /conversations/:conversationId`; `GET /history` | Schedule and execution history. |
| `POST /:id/cancel`; `POST /:id/reschedule` | Cancel or reschedule tenant follow-up. |

### Rules and automation — `/api/rules`

| Method/path | Permission | Purpose |
|---|---|---|
| `GET /` | `rules:read` | Read tenant rules. |
| `PUT /` | `rules:update` | Validate and update tenant rules. |

Rule event outbox/execution work is worker-driven; no separate public execution endpoint is documented.

### Alerts, system, metrics, logs, events and simulator

| Prefix/method/path | Permission | Purpose / safety note |
|---|---|---|
| `GET /api/alerts` | `conversations:read` | Tenant alert list. |
| `POST /api/alerts/:id/action` | Action-specific; review requires reply approval; takeover permission for takeover | Approve/edit fail closed without immutable draft association; approval never sends. |
| `GET /api/system/status` | `system:read` | Tenant system-control status. |
| `POST /api/system/pause` | `system:control` | `{paused:boolean, reason?}` pause/resume; transactional audit. |
| `GET /api/metrics` | `analytics:read` | Bounded tenant analytics date range. |
| `GET /api/logs` | `audit:read` | Bounded/cursor tenant audit retrieval with safe fields. |
| `GET /api/events` | `pipeline:read` | Authenticated SSE pipeline event stream; replay cursor via `Last-Event-ID`. |
| `POST /api/dev/inbound/simulate` | `inbound:simulate`; development only | Simulates inbound processing using tenant account context; no real send/provider webhook. |

No `/api/webhooks/email-inbound` production route is mounted.

## 13. Tests and verification evidence

### Test organization

Backend tests use Node's built-in `node:test` runner and TypeScript type stripping. Test files cover auth, health, leads, email accounts, inbound email, conversations, Knowledge Base, AI intelligence/replies/approvals/workflow, outbound, follow-ups, rules, and Phase 2 modules.

PostgreSQL integration files:

- `apps/api/tests/conversations.postgres.integration.test.ts`
- `apps/api/tests/inbound-emails.postgres.integration.test.ts`
- `apps/api/tests/leads.postgres.integration.test.ts`

They require explicit isolated database URL and acknowledgement variables; they were intentionally skipped in this verification. No source test result proves live transaction semantics.

Frontend has no configured automated unit/component test command or E2E suite.

### Verification run on 2026-12-17

| Command/check | Result | Interpretation |
|---|---|---|
| `npm test` in `apps/api` | 147 total; 144 pass; 0 fail; 3 skip | Unit/API/service tests pass; three PostgreSQL suites skipped. |
| `npm run typecheck` in `apps/api` | Pass | TypeScript test/application check. |
| `npm run build` in `apps/api` | Pass | API build succeeds. |
| `npm run prisma:validate` in `apps/api` | Pass | Schema/config syntax valid; does not connect to DB. |
| `npm run build` in `apps/web` | Pass | Includes `tsc -b`; Vite bundle generated. |
| `npm run lint` in `apps/web` | Fail | One `react-hooks/set-state-in-effect` diagnostic at `src/pages/agent-config-page.tsx:41`; no other lint diagnostics observed. |
| Frontend tests | Not run/unavailable | No test script/framework exists. |
| Browser E2E/provider/database | Not run | Requires approved configured integrations/test environment. |

Vite reports a minified JavaScript chunk above 500 kB. It is a warning, not a build failure.

## 14. Implementation status matrix

Status definitions:

- **IMPLEMENTED:** source and reasonable module coverage exist.
- **PARTIALLY IMPLEMENTED:** source exists but meaningful required functionality remains.
- **SOURCE-TESTED:** local source tests pass; live integration is not verified.
- **NOT VERIFIED:** configuration or source exists but runtime integration is unconfirmed.
- **NOT IMPLEMENTED:** required capability is absent.
- **BLOCKED:** requires approved permissions, credentials, migration, or isolated external setup.

| Module | Current status | What exists | What is missing | Validation evidence | Next action |
|---|---|---|---|---|---|
| Authentication | SOURCE-TESTED | Login/register/refresh/logout, CSRF, tenant selection, in-memory frontend token | Live DB race tests, email verification/password reset, permission provisioning | Auth source tests; full API suite | Add approved auth PostgreSQL integration and role policy |
| Authorization | PARTIALLY IMPLEMENTED | Exact-key default-deny permission middleware and tenant context | Approved role/permission matrix and provisioning/admin lifecycle | Route authorization tests | Approve least-privilege matrix; provision only with approval |
| Leads | SOURCE-TESTED | CRUD/import, tenant-scoped validation | DB uniqueness/concurrency verification | Unit/API tests pass; PG suite skipped | Run isolated PG tests after reviewed migration |
| Gmail OAuth/accounts | NOT VERIFIED | OAuth, encrypted tokens, list/connect/sync/disconnect | Live Google config/consent/callback UX, Gmail verification, re-consent flow | Mock account tests pass | Configure approved test Google project and account |
| Inbound processing | SOURCE-TESTED | Sync-backed normalize/deduplicate/persist/AI initiation | Production webhook/Pub/Sub and database integration | Unit tests pass; PG suite skipped | Design provider webhook ingress and test isolated DB |
| Conversations/takeover | SOURCE-TESTED | Inbox, history, status, assignment, takeover/release | Real multi-worker transaction tests | Unit/API pass; PG suite skipped | Execute isolated concurrency integration |
| Knowledge Base/RAG | SOURCE-TESTED | Versioned sources, extraction, approval, embedding/retrieval | Live embedding, pgvector deployment, some frontend operations | Mock tests pass; Prisma validates | Review/apply migrations only after approval; provider test |
| AI intelligence | SOURCE-TESTED | Validated classification and escalation fallback | Live Gemini behavior and costs | Provider-mocked tests pass | Approved non-production provider integration |
| Reply drafting/approval | SOURCE-TESTED | Immutable drafts, exact approval/version, request changes | Live provider and DB transactional verification | Mock tests pass | Isolated DB tests; preserve no-send-on-approval contract |
| Outbound send | NOT VERIFIED | Safety gates, approval/suppression/idempotency/reconciliation | Live Gmail send/reconciliation evidence and deployed schema | Mock provider tests pass | Isolated DB + explicitly approved controlled test mailbox |
| Follow-ups | SOURCE-TESTED | Durable rows, poll/lease worker, reply suppression, approval gating | PostgreSQL worker/concurrency verification | Local tests pass | Isolated DB worker tests |
| Rules engine | SOURCE-TESTED | Rule API, outbox/execution worker, constrained events/actions | PostgreSQL concurrency verification | Local tests pass | Isolated DB tests; keep action allowlist bounded |
| Alerts | PARTIALLY IMPLEMENTED | List/dismiss/takeover and frontend queue | Approve/edit need immutable alert-to-draft/approval association | Focused tests confirm fail-closed behavior | Design and approve schema/workflow before enabling |
| System controls | SOURCE-TESTED | Tenant status and pause/resume with transactional audit | Existing-tenant initialization/backfill; live worker integration | Focused + full API tests pass | Plan safe existing-tenant initialization after DB approval |
| Audit logs | SOURCE-TESTED | Tenant-scoped retrieval, bounded cursor and redaction | Frontend pagination/complete live audit refresh | Module tests pass | Wire pagination and verify retention policy |
| Analytics | SOURCE-TESTED | Tenant-scoped bounded metrics | E2E data correctness/production query behavior | Unit tests pass | Validate queries against isolated migrated DB |
| Pipeline SSE | SOURCE-TESTED | Authenticated stream, replay cursor, tenant checks | Real browser reconnect/load/E2E verification | Module tests pass | Add frontend streaming regression/E2E test |
| Development simulator | SOURCE-TESTED | Dev-only route, auth/permission, tenant-derived account | Production webhook is separate work | Tests assert disabled outside development | Keep development-only; implement signed provider ingress |
| Frontend integration | PARTIALLY IMPLEMENTED | Auth, dashboard, leads, conversations, knowledge, account, analytics, controls, SSE | Some API workflows, auth/OAuth return, pagination, regression tests | Build pass; lint one failure | Fix lint and add frontend test/E2E strategy |
| Database deployment | BLOCKED | Prisma schema validates | Reviewed migration baseline/application/integration DB | `prisma validate` only | Inventory schema diff and prepare migration for approval |
| Production deployment | NOT IMPLEMENTED / NOT VERIFIED | Environment variables and server scripts exist | Hosting, TLS/cookies/CORS, secrets manager, monitoring, backups, webhook | No deployment evidence | Design and test deployment separately |

## 15. Remaining work and prioritized roadmap

Priorities: **P0** blocks safe integration/production, **P1** required for complete product behavior, **P2** polish/operational maturity. Statuses below describe current evidence, not estimates.

| Priority / status | Task and dependencies | Likely files/modules | Acceptance criteria | How to test |
|---|---|---|---|---|
| P0 — BLOCKED | Establish a reviewed Prisma migration baseline; depends on schema inventory and isolated DB approval | `apps/api/prisma/schema.prisma`, `prisma.config.ts`, new reviewed migration(s), `docs/DATABASE_DESIGN.md` | Schema diff is reviewed against target; tenant FKs/unique indexes/vector extension and backfills are explicit; no production DB touched | Prisma validate/generate, then approved isolated DB migrate and PG suite |
| P0 — BLOCKED | Approve and implement least-privilege tenant role provisioning; depends on product role matrix | `apps/api/src/auth/permissions.ts`, auth/role admin module, tests, auth docs | Initial owner/admin lifecycle is explicit; role grants are audited and default-deny remains | Permission matrix tests and cross-tenant API tests |
| P0 — PARTIAL | Verify system controls for existing tenants; depends on migration/role permissions | system module, auth tenant registration, worker modules | Missing/legacy row behavior is safe, authorized pause/resume works, error state cannot be cleared by toggle | Repository unit + isolated multi-worker PG tests |
| P0 — BLOCKED | Test complete auth lifecycle in browser with deployment-equivalent origins | `apps/web/src/providers/`, `services/auth-api.ts`, API auth routes/CORS config | Login/register/refresh/logout/tenant switch work; CSRF/cookies meet deployment attributes; no browser storage tokens | Browser tests with local API and isolated auth DB |
| P0 — BLOCKED | Verify Gmail OAuth and account sync with a controlled test tenant/account | `email-accounts/`, frontend email accounts page, safe OAuth config | State/PKCE/permission binding verified; encrypted token stored; sync is idempotent; no unintended send | Approved Google test project; mocked tests first, then controlled account |
| P0 — NOT IMPLEMENTED | Implement production Gmail inbound provider ingress; depends on provider decision, webhook authentication, receipt schema and migrations | `apps/api/src/app.ts`, new webhook module, inbound processor, receipt model/schema/tests | Signature/token verified, tenant/account resolved safely, stable event dedupe, bounded retry/lease and safe error handling | Unit signature/replay tests + isolated DB integration; provider sandbox |
| P0 — PARTIAL | Resolve alert approve/edit workflow through immutable draft association; requires design/schema approval | `apps/api/src/modules/alerts/`, `Alert`, `DraftVersion`, `ApprovalRequest`, frontend conversations | Action addresses exact pending approval/draft/hash; rejects stale/raced changes; approval never triggers send | Concurrency tests and explicit test proving no send |
| P1 — BLOCKED | Verify AI + embedding integrations under approved data-handling settings | AI modules, `knowledge-base/`, env/secrets deployment | Provider credentials configured outside source; structured output validated; failures conservative; data retention accepted | Provider sandbox with non-sensitive fixtures and rate/error tests |
| P1 — PARTIAL | Complete frontend API contract integration and pagination | `apps/web/src/services/api.ts`, pages, types, providers | Real response shapes/error/loading/empty states align; tenant change clears old data; no fabricated data | Contract tests once frontend framework approved; browser integration |
| P1 — NOT VERIFIED | Verify outbound send, retries, suppression and uncertain reconciliation in isolation | `outbound-emails/`, DB migration, test mailbox config | Only exact approved version sends; duplicate request cannot double-send; unknown submission reconciles without blind retry | Mock state tests then isolated DB/provider test with explicit send approval |
| P1 — NOT VERIFIED | Verify follow-up and rules workers against PostgreSQL concurrency | follow-up/rules repositories/workers and integration tests | Concurrent workers claim once; stale rule versions and inbound replies suppress action; retry/dead-letter is bounded | Isolated PostgreSQL multi-worker integration test |
| P1 — PARTIAL | Add frontend test strategy and repair known lint failure | `apps/web/package.json`, `agent-config-page.tsx`, pages/providers | Existing lint passes; critical auth/tenant/action flows have repeatable test coverage | `npm run lint`, chosen approved framework tests, browser suite |
| P2 — PARTIAL | Improve OAuth callback return UX and account status refresh | email account page, auth/router callback experience | User returns to correct tenant app route; callback errors are safe and actionable | Browser OAuth test with provider sandbox |
| P2 — PARTIAL | Add audit and alerts pagination/refresh UX | analytics/conversations pages, API service/types | Cursor/page controls consume server pagination and handle stale cursors | UI/API contract tests |
| P2 — NOT VERIFIED | Deployment and operations readiness | deployment docs, CI, infra configuration | TLS, cookie/CORS topology, secret management, health checks, backups, alerting, retention documented | Staging deployment and operational runbook exercises |
| P2 — PARTIAL | Reconcile stale project docs with source | `FRONTEND_HANDOFF.md`, `docs/CONTRACT.md`, `docs/BACKEND_IMPLEMENTATION_PLAN.md`, `apps/api/README.md` | Old proposed routes and disabled-feature statements are labeled historical or replaced | Documentation review; compare to route schemas |

### Recommended order

1. Preserve and inspect the worktree; approve database target and migration approach.
2. Review schema deltas, constraints, pgvector needs, tenant backfills, and migration baseline.
3. Approve role-permission matrix and controlled permission provisioning.
4. Apply migrations only to a separately approved isolated database; run PostgreSQL integration tests.
5. Verify auth/tenant lifecycle and system-control state in the browser.
6. Verify Gmail OAuth/sync with a controlled account; implement production webhook only after provider ingress design.
7. Resolve alert-to-draft approval association without coupling approval to sending.
8. Test AI/knowledge and outbound safety against isolated providers/test mailboxes.
9. Verify follow-up/rules workers, retries, concurrency and suppression in PostgreSQL.
10. Finish frontend integration, pagination, lint and automated browser tests.
11. Complete deployment, monitoring, documentation and final E2E evidence.

## 16. Known limitations and unverified facts

1. **Schema deployment:** Prisma validation passed but says nothing about database state. No reviewed migration baseline/application is evidenced.
2. **Permissions:** roles default-deny; registration creates owner with empty permissions; no role provisioning should be assumed.
3. **Database concurrency:** three PostgreSQL integration suites skipped; mocked tests cannot establish transaction isolation or worker claim correctness.
4. **Google:** no live OAuth, token refresh, sync, send, revoke, webhook, or callback return test.
5. **AI/embedding:** no live Gemini/OpenAI call; secret/provider setup and data-processing approval remain external.
6. **Production inbound:** only account sync and dev simulator; no production Gmail Pub/Sub ingress.
7. **Alerts:** approve/edit fail closed until immutable draft association exists; approval itself does not send.
8. **Frontend test coverage:** no frontend test framework or E2E test suite.
9. **Frontend lint:** one failure at `agent-config-page.tsx:41`.
10. **Bundle:** frontend production build succeeds with >500 kB chunk warning.
11. **Knowledge Base frontend:** website-text ingestion, retrieval tooling, and reindex workflows are not all surfaced.
12. **Analytics/audit:** backend is tenant-scoped; browser pagination/full refresh workflows are incomplete.
13. **OAuth user experience:** callback JSON response may require improved app return/navigation behavior.
14. **Existing tenants:** new registrations initialize `SystemControl`; existing tenant records may lack it and are treated as paused/fail-closed.
15. **Deployment:** TLS, secure cookies, CORS, production secrets, database backups, monitoring and operational runbooks were not deployed or tested.
16. **Static shared retriever:** `shared/knowledge/retriever.ts` is separate from backend pgvector RAG; runtime asset packaging needs review if used in a built API.
17. **Campaign workflow:** no complete marketing campaign builder, delivery analytics, or broad provider tracking flow is evidenced.

## 17. How the next developer or AI coding agent should continue this project

Before any implementation:

1. Read this document completely and verify claims against current source.
2. Inspect branch, `git status`, relevant files, tests, and current API contracts.
3. Preserve all teammate/uncommitted changes; continue from current implementation rather than rebuilding.
4. Follow the established module layout and controller/service/repository separation where appropriate.
5. Keep frontend/backend contracts aligned; never invent fields or route semantics.
6. Preserve tenant isolation and exact-key default-deny authorization.
7. Keep approval, draft version/hash, suppression, takeover, pause, idempotency and provider reconciliation checks intact.
8. Add focused tests for every significant behavior and explicitly distinguish mocks from PostgreSQL/provider verification.
9. Update this document and relevant module contract docs whenever behavior or API contracts change.
10. Implement in dependency order and report exact changed files, behavior, test results and unresolved risks.

### Strict operational rules

- Never expose secrets or ask a user to paste credentials into chat.
- Never run migrations or modify a live/production database without explicit approval.
- Never send real emails or call live providers without explicit approval.
- Never provision permissions or alter tenant access without explicit approval.
- Never commit, push, reset, clean or discard Git changes without explicit approval.
- Inspect Git status before changes and preserve existing uncommitted changes.
- Do not delete/rewrite modules without understanding dependencies and tests.
- Prefer small, focused, incremental changes; inspect the relevant code and tests first.
- Run the narrowest relevant tests before broader checks.
- Ask for approval before risky, irreversible, external, or database operations.

### Recommended first task

**P0: prepare a read-only schema/migration readiness report for an explicitly isolated local test database.** Start by comparing the current Prisma schema with the database-design notes and enumerating required extensions, indexes, backfills, and tenant-qualified constraints. Do not connect or migrate during this first task. Present a migration plan for approval before any database operation. In parallel, prepare the role-permission matrix for product approval; do not grant permissions while the matrix is undecided.

## 18. Source references

Primary source references for future verification:

- [Backend app composition](../apps/api/src/app.ts)
- [Backend server/workers](../apps/api/src/server.ts)
- [Backend environment schema](../apps/api/src/config/env.ts)
- [Prisma schema](../apps/api/prisma/schema.prisma)
- [API package scripts](../apps/api/package.json)
- [API setup and API module documentation](../apps/api/README.md)
- [Authentication source](../apps/api/src/auth/)
- [Backend tests](../apps/api/tests/)
- [Frontend app/router](../apps/web/src/App.tsx)
- [Frontend navigation](../apps/web/src/config/navigation.ts)
- [Frontend API service](../apps/web/src/services/api.ts)
- [Frontend HTTP/auth clients](../apps/web/src/services/http-client.ts)
- [Frontend auth provider](../apps/web/src/providers/auth-provider.tsx)
- [Frontend pages](../apps/web/src/pages/)
- [Frontend package scripts](../apps/web/package.json)
- [Shared lexical retriever](../shared/knowledge/retriever.ts)
- [Historical frontend handoff](../FRONTEND_HANDOFF.md)
- [Historical/approved API contract notes](CONTRACT.md)
- [Database design notes](DATABASE_DESIGN.md)
- [Auth and authorization notes](AUTHENTICATION_AND_AUTHORIZATION.md)

When a reference here conflicts with running source, route validation schemas, tests, or current `app.ts` mounts, verify the code and update the document instead of following a stale proposal.
