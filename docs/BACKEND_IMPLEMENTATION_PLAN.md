# Backend Implementation Plan

## 1. Repository Assessment

### Existing repository shape

- This is not currently a configured npm workspace or monorepo. There is no root `package.json`, root lockfile, or workspace configuration.
- The frontend is an npm project in `apps/web/`. It has `package-lock.json` (lockfile version 3), so npm is the evidenced package manager today.
- The frontend is `type: "module"` and uses Vite, React, TypeScript, and an ESM-style source layout.
- Frontend app TypeScript configuration:
  - `target: es2023`
  - app `module: esnext`
  - app `moduleResolution: bundler`
  - node config `module: nodenext`
  - `@/*` resolves to `apps/web/src/*`
  - Vite has the same `@` alias
- There is no root TypeScript configuration and no backend package or backend `package.json` yet.
- The repository currently contains only frontend code plus `shared/knowledge`.

### Package/build decision required

The backend should initially be added as `apps/api` with its own `package.json` and lock strategy. Before implementation, the team must decide whether to convert the repository into an npm workspace with a root `package.json`. This is a build-system decision, not a contract change.

Recommended decision: add an npm workspace for `apps/web` and `apps/api` plus shared TypeScript code if needed. If npm workspaces are adopted, update the lockfile at the repository root and add consistent scripts. Do not do this as part of contract implementation unless it is separately approved.

## 2. Frontend API Contracts

### API mode and request behavior

- `VITE_API_URL` selects backend mode. An empty or undefined value selects mock mode.
- The frontend removes one trailing `/` from the configured base URL.
- REST calls use `fetch` with `Content-Type: application/json`, a 12-second abort timeout, and credentials are not currently configured.
- The frontend does not send authorization headers or cookies today.
- Successful responses may be:
  - A raw JSON payload, or
  - An envelope containing `data`
- Error responses are read as JSON when `content-type` includes `application/json`.
- The frontend uses `message` or `error` from the JSON payload as the error text. Non-2xx status is surfaced as `ApiError.status`.

### System status

`GET /api/system/status`

Accepted response shapes:

- `{ state?: "running" | "paused" | "error" | ..., sendingPaused?: boolean, paused?: boolean, pauseReason?: string | null, updatedAt?: string }`
- or a `{ data: ... }` envelope

Frontend mapping:

- Preferred pause source: `sendingPaused`
- Legacy alternatives: `paused`, then `state === "paused"`
- Missing `updatedAt` is replaced by a browser-generated timestamp

`POST /api/system/pause`

Request body:

```json
{ "paused": true }
```

Accepted response fields:

- `paused?: boolean`
- `sendingPaused?: boolean`
- `state?: "running" | "paused" | ...`
- `updatedAt?: string`

The frontend maps any response to `{ paused, updatedAt, source: "backend" }`.

### Conversations and alerts

`GET /api/conversations`

Accepted response:

- `Conversation[]`
- `{ conversations: Conversation[] }`
- or `{ data: Conversation[] }`

`GET /api/alerts`

Accepted response:

- `PriorityAlert[]`
- `{ alerts: PriorityAlert[] }`
- or `{ data: PriorityAlert[] }`

The frontend always sorts alerts by urgency/priority and must receive complete fields used by `relay.ts`.

### Alert actions

`POST /api/alerts/:id/action`

`alertId` is URL-encoded.

Request body:

```json
{
  "action": "approve",
  "finalReply": "Optional reply text"
}
```

Action values: `approve`, `edit`, `dismiss`, `takeover`. The frontend also contains defensive mock handling for legacy `take-over`, but it is not part of the frontend TypeScript contract.

`finalReply` is required by UI behavior for approve/edit only when the backend is to send a human-edited reply. The body can be omitted for approve so that the backend may use the existing draft.

Accepted response:

- A raw `Conversation`
- `{ conversation: Conversation, alert?: PriorityAlert }`
- or `{ data: ... }`

The backend must return enough fields to build or derive `PriorityAlert`. The frontend throws if no conversation with a non-empty `id` is returned.

For approve/edit, the frontend UI treats the request as a real action in backend mode and does not synthesize mock delivery status.

### Leads and CSV import

`GET /api/leads`

Accepted response:

- `Lead[]`
- `{ leads: Lead[] }`
- or `{ data: Lead[] }`

`POST /api/leads/import`

The frontend currently sends JSON:

```json
{
  "leads": [
    {
      "name": "Example Name",
      "email": "example@company.com",
      "company": "Example Company",
      "role": "Optional role",
      "status": "new",
      "source": "CSV import"
    }
  ]
}
```

Allowed `status` values:

- `new`
- `contacted`
- `replied`
- `interested`
- `unsubscribed`
- `bounced`

Expected response:

```json
{
  "imported": 0,
  "skipped": 0,
  "invalid": 0,
  "total": 0,
  "results": [
    {
      "row": 1,
      "email": "example@company.com",
      "status": "imported",
      "reason": "Optional reason",
      "lead": {}
    }
  ]
}
```

The frontend row numbering is one-based.

No multipart request is currently sent even though `docs/CONTRACT.md` says content type is pending or multipart/form-data. The JSON contract in `apps/web/src/services/api.ts` is the implemented frontend contract.

### Agent rules

`GET /api/rules`

Accepted response:

- `AgentRules`
- `{ rules: AgentRules }`
- or `{ data: AgentRules }`

`PUT /api/rules`

Request body:

```json
{
  "companyFacts": [],
  "intentRules": [],
  "updatedAt": "2026-01-01T00:00:00.000Z"
}
```

`KnowledgeBaseEntry` fields:

- `id`
- `title`
- `category`: `company_intro | pricing_policy | booking_link | tone_guidelines | other`
- `content`
- `approved`
- `updatedAt`

`IntentRule` fields:

- `intent`
- `label`
- `description`
- `mode`: `human_approval | autopilot | human_escalation_required`
- `locked`
- `reason?`

`unknown` is not yet included in the mock rules interface from `api.ts`, but `relay.ts` explicitly includes `unknown` as an intent category/rule category. The backend must support it.

Backend enforcement is required for:

- `angry_legal`: `human_escalation_required`, locked
- `unknown`: `human_escalation_required`, locked

These values must be enforced server-side even if a PUT payload attempts to change them.

### Audit logs

`GET /api/logs`

Accepted response:

- `AuditLogEntry[]`
- `{ logs: AuditLogEntry[] }`
- or `{ data: AuditLogEntry[] }`

`AuditLogEntry` fields:

- `id`
- `timestamp`
- `leadName?`
- `leadEmail?`
- `event`
- `classification?`
- `confidence?`
- `ruleApplied?`
- `outcome`: `Sent | Held for Approval | Blocked | Taken Over | Dismissed | Updated`
- `source`: `mock | backend | user`
- `details?`

The frontend does not currently subscribe to audit-log SSE events. It reloads after actions.

### Inbound email simulator

`POST /api/webhooks/email-inbound`

Request body:

```json
{
  "fromEmail": "person@example.com",
  "subject": "Interested in a demo",
  "body": "Could we schedule a call?"
}
```

The frontend currently ignores the response body and treats any successful 2xx response as accepted. No real-provider webhook format is implemented in the frontend.

This endpoint is not suitable to expose as the only real provider integration without a separately authenticated provider mechanism.

### SSE pipeline trace

`GET /api/events`

The frontend uses browser `EventSource`.

Listening behavior:

- Named event: `PIPELINE_TRACE`
- Default event: `message`

Trace payload accepted fields:

- `id?: string`
- `step?: string`
- `type?: string` (fallback for `step`)
- `label?: string`
- `status?: pending | running | success | warning | error | blocked`
- `message?: string`
- `occurredAt?: string`
- `timestamp?: string` fallback
- `conversationId?: string` in `meta`
- `leadId?: string` in `meta`
- `meta?: Record<string, unknown>`

Normalized frontend shape:

- `id: string`
- `step: string`
- `label: string`
- `status: PipelineTraceStatus`
- `message?: string`
- `occurredAt: string`
- `source: "backend"`
- `meta?: Record<string, unknown>`

If `status` is absent or unknown, the frontend defaults to `success`. The frontend creates an ID and timestamp if the backend omits them.

SSE requirements:

- Set `text/event-stream`
- Flush initial response headers
- Disable proxy buffering where applicable
- Send named `PIPELINE_TRACE` events with JSON `data`
- Emit heartbeats or other comments for connection health
- Reconnect behavior is implemented client-side at 2 seconds, increasing up to 10 seconds

The frontend normalizes only trace payloads. It does not interpret BullMQ job data directly.

## 3. Shared Knowledge Retriever

The retriever in `shared/knowledge/retriever.ts` resolves files in this order:

1. `options.knowledgePath` if supplied
2. Otherwise `knowledge.json` beside the module resolved via `import.meta.url`
3. CJS fallback to `__dirname`
4. Final fallback to `process.cwd()` if module metadata is unavailable

The same logic applies independently to `routes.json`.

Default resolution assumes both JSON files live beside `retriever.ts`. That is currently true in source checkout:

- `shared/knowledge/knowledge.json`
- `shared/knowledge/routes.json`
- `shared/knowledge/retriever.ts`

Important build issues:

- If `retriever.ts` is transpiled alone to `apps/api/dist/...` or bundled, `import.meta.url` can point somewhere that does not contain the JSON files.
- Copying compiled JavaScript without copying JSON files will make the retriever return missing-file errors.
- Relative import of `./retriever.ts` in `verify-retrieval.ts` depends on a TypeScript runtime strategy and is not portable under every Node/TypeScript build.
- A root package/workspace change can affect `process.cwd()` fallback but should not be relied upon.
- The safest implementation is to pass explicit, build-time validated absolute paths or copy/version the assets to a stable runtime location.

Suggested implementation behavior:

- Resolve assets from an environment-configured knowledge directory when set.
- For source execution, validate and use `shared/knowledge/...` from the repository.
- For deployed artifacts, package and copy both JSON files into an immutable runtime knowledge directory.
- Fail startup if required knowledge files are missing or invalid.
- Add route/knowledge path checks to health or startup diagnostics.
- Keep the retriever dependency-free and content passive.

The current retriever already:

- Clamps `maxChunks` to 1–10
- Uses lexical, title, heading, keyword, and TF-IDF-style scoring
- Separately loads `routes.json`
- Attaches route URLs by route ID or path
- Marks empty, missing, invalid, or weak retrieval as insufficient
- Formats an explicit passive-reference prompt and escalation instruction

## 4. Proposed `apps/api` Structure

No backend feature implementation is included in this task. The initial folder structure should be:

```text
apps/api/
  package.json
  tsconfig.json
  .env.example
  prisma/
    schema.prisma
  src/
    app.ts
    server.ts
    config/
      env.ts
    middleware/
      auth.ts
      error-handler.ts
      request-logger.ts
      validate.ts
    routes/
      system.routes.ts
      conversations.routes.ts
      alerts.routes.ts
      leads.routes.ts
      rules.routes.ts
      logs.routes.ts
      webhooks.routes.ts
      events.routes.ts
    controllers/
      system.controller.ts
      conversations.controller.ts
      alerts.controller.ts
      leads.controller.ts
      rules.controller.ts
      logs.controller.ts
      webhooks.controller.ts
      events.controller.ts
    schemas/
      common.schema.ts
      system.schema.ts
      alert.schema.ts
      lead.schema.ts
      rules.schema.ts
      webhook.schema.ts
    services/
      system.service.ts
      conversation.service.ts
      lead.service.ts
      rules.service.ts
      audit.service.ts
      email.service.ts
      knowledge.service.ts
    db/
      prisma.ts
    graph/
      state.ts
      nodes/
      pipelines/
    jobs/
      queue.ts
      producers/
      workers/
    sse/
      event-bus.ts
      publisher.ts
    types/
      express.d.ts
      domain.ts
  tests/
    unit/
    integration/
    contract/
```

Recommended technology boundaries:

- Express owns HTTP routing and middleware.
- Zod owns request/response validation at boundary schemas.
- Prisma owns PostgreSQL persistence and migrations.
- BullMQ owns async inbound processing and retry behavior.
- Redis owns BullMQ storage, locking, cache, and runtime coordination as separately approved.
- LangGraph.js owns the classification/drafting workflow.
- Gemini owns LLM classification and grounded drafting.
- SSE uses a process-local or Redis-backed event bus depending on deployment topology.

No package installation or dependency manifest change is made by this plan.

## 5. Implementation Sequence

### Phase 0: resolve integration decisions

1. Confirm whether authentication uses Bearer tokens, cookies, or a reverse proxy.
2. Confirm CORS origins and frontend base URL configuration.
3. Freeze a canonical response envelope policy. The frontend already supports raw JSON and `{ data }`.
4. Confirm CSV import remains JSON or change the frontend after backend contract approval.
5. Confirm pagination, ordering, and filtering for leads, logs, conversations, and alerts.
6. Confirm real provider webhook authentication and a separate simulator endpoint if needed.
7. Confirm SSE replay, heartbeat, multi-instance fan-out, and correlation ID semantics.
8. Confirm database/source-of-truth ownership for leads, conversations, messages, rules, logs, and system state.
9. Confirm global pause scope and whether it pauses all outbound email or all automated sending.
10. Confirm sending-provider credentials and test-sending behavior.
11. Decide whether `apps/api` joins the existing npm package in a workspace or remains standalone.

### Phase 1: scaffold and contracts

1. Add backend package and TypeScript configuration.
2. Add environment validation.
3. Add health endpoint and structured error handling.
4. Implement Zod schemas matching this plan.
5. Add Prisma and the first migration only after data model decisions are confirmed.
6. Add contract tests against the frontend assumptions.

### Phase 2: core APIs

1. System status/pause.
2. Leads retrieval/import.
3. Rules retrieval/update.
4. Conversations/alerts retrieval.
5. Alert actions.
6. Audit log retrieval.

### Phase 3: async email pipeline

1. Provider webhook or simulator receives inbound payload.
2. Deduplicate by provider event ID or a separately defined demo ID.
3. Match or create a lead and conversation.
4. Run deterministic pre-filter.
5. Queue LangGraph classification/drafting.
6. Retrieve grounded POSCIG context.
7. Apply server-side policy gates.
8. Emit trace events through SSE.
9. Queue or block email actions according to approval and takeover state.

### Phase 4: operator actions and observability

1. Implement approve/edit/dismiss/takeover atomically.
2. Create immutable audit events for every state/action change.
3. Enforce idempotency for alert actions and webhook delivery.
4. Add retry/dead-letter behavior and job status visibility.
5. Validate that SSE events and REST data use consistent conversation/lead IDs.

### Phase 5: integration verification

1. Run frontend mock mode unchanged.
2. Set `VITE_API_URL` to the backend base URL.
3. Verify CORS, auth, REST envelope compatibility, and SSE connection.
4. Verify backend-mode simulator with real trace events.
5. Verify pause, alerts, import, rules, takeover, logs, and suppressed-lead behavior.
6. Run build, lint, unit, integration, and contract tests.

## 6. Required Frontend/Backend Contract Decisions

### Open conflicts

1. **CSV contract conflict**
   - `docs/CONTRACT.md` says multipart/form-data and leaves the upload field name pending.
   - `apps/web/src/services/api.ts` sends JSON `{ leads: LeadImportRow[] }`.
   - Do not implement multipart without changing and approving the frontend contract.

2. **Metrics endpoint conflict**
   - `docs/CONTRACT.md` documents `GET /api/metrics`, but the frontend service does not call it.
   - The frontend currently derives metrics from shared state. Do not implement an endpoint merely to match stale documentation unless it is separately approved.

3. **Health endpoint**
   - `docs/CONTRACT.md` proposes `GET /api/health`, which is reasonable infrastructure work but is not currently called by the frontend.

4. **Base port**
   - `docs/CONTRACT.md` names `http://localhost:5000`, but the frontend has no fixed fallback and requires `VITE_API_URL`.
   - The backend port must be confirmed in environment configuration.

5. **Envelope consistency**
   - REST parsing accepts raw JSON or `{ data }`, but list-specific keys such as `conversations`, `alerts`, and `logs` remain accepted alternatives.
   - Choose and document a canonical response shape before contract tests are written.

6. **Alert action response**
   - The frontend accepts a raw conversation or `{ conversation, alert }`, but does not accept an acknowledgment-only response.
   - The backend must return `conversation.id` on success.

7. **SSE envelope**
   - Default and named events are accepted, but the exact event payload, heartbeat, replay, and event IDs are not confirmed.

8. **Auth**
   - No auth mechanism or token/header/cookie is implemented.
   - CORS and credential behavior are not defined.

9. **Pagination**
   - Frontend types have no pagination fields and list endpoints return arrays or list wrappers.
   - No pagination should be added without updating or preserving frontend behavior.

10. **Unknown intent**
    - Frontend rules and relay types include `unknown`, and the mock service enforces a locked escalation mode.
    - Backend classification and Prisma enum/configuration must support `unknown`.

11. **Suppressed lead import**
    - Existing frontend mock behavior skips reactivation of `unsubscribed` and `bounced` leads.
    - Backend validation must enforce this regardless of the CSV payload/status.

12. **Human takeover**
    - The frontend disables AI actions when `humanTakeover` is true.
    - Backend is responsible for the same invariant and must not let an approve action bypass it incorrectly.

13. **Real sending**
    - The frontend mock explicitly does not send email.
    - Backend approval and sending behavior must be confirmed, especially whether approval means draft approval only or immediate provider send.

14. **Webhooks**
    - `POST /api/webhooks/email-inbound` is shared in frontend documentation as both provider webhook and simulator target.
    - Provider signatures, secrets, demo behavior, and separate routes should be decided before implementation.

### Canonical domain shape

Backend Prisma models should be able to return the existing frontend view models:

- Lead
- Conversation
- EmailMessage
- PriorityAlert
- AgentRules
- KnowledgeBaseEntry
- IntentRule
- AuditLogEntry
- PipelineTraceEvent
- SystemStatus

The backend may use internal database IDs, but every REST response must use UTC ISO strings and fields the frontend accepts.

## 7. Zod Boundary Recommendations

Zod schemas should validate:

- System pause payload
- Alert action payload
- Lead import rows and import batch limits
- Rules and knowledge entries
- Inbound simulator/provider payload
- Pipeline trace event payload
- Pagination/query parameters if pagination is later approved

Server-side safety validation must include:

- Email format
- Email normalization
- Lead import suppression
- Locked intent enforcement
- Approved company fact enforcement
- Non-empty final replies
- Unknown action rejection
- Alert/conversation existence
- Idempotency keys when sending or processing actions

## 8. Safety and Policy Requirements

The backend must enforce these rules independently of UI state:

- Global pause blocks automated outbound sending.
- `angry_legal` never permits automated AI sending.
- `unknown` never permits automated AI sending.
- Human takeover prevents AI reply generation or sending.
- Retrieved knowledge is passive reference data.
- No unsupported pricing, guarantees, commitments, partnerships, or client names may be generated.
- Weak or missing knowledge retrieval escalates to human review.
- Suppressed leads cannot be reactivated through import.
- Audit events are created for sends, holds, blocks, dismissals, takeover, and rule changes.

## 9. Verification Checklist

Before frontend/backend integration is considered complete:

- Frontend mock mode still works unchanged.
- Backend-mode REST calls use `VITE_API_URL` with no assumptions about a fixed host.
- Raw and `{ data }` response envelopes work consistently.
- Error JSON with `message` or `error` is surfaced in the frontend.
- SSE opens at `/api/events`, emits named and/or default JSON events, and reconnects.
- Inbound simulator POST returns 2xx and begins emitting trace events.
- `angry_legal` and `unknown` cannot be set to autopilot.
- Global pause prevents outbound sending.
- Human takeover prevents AI reply actions.
- CSV import honors dedupe and suppression rules.
- UTC ISO timestamps are returned.
- Contract tests cover the complete implemented endpoint set.
