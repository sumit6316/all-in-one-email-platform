# Frontend-Backend API Contract

Project: AI-Powered Email Outreach & Lead Management Agent

Frontend:
React + TypeScript + Vite

Backend:
Node.js + Express + TypeScript

Database:
PostgreSQL + Prisma

Base URL:
http://localhost:5000

---

## 1. Dashboard Metrics

GET /api/metrics

Purpose:
Retrieve dashboard statistics, email activity and lead metrics.

Authentication: bearer access token, active tenant, `analytics:read`.

Optional query parameters `from` and `to` are ISO-8601 timestamps with offsets.
The range is half-open (`from` inclusive, `to` exclusive), defaults to the prior
30 days through the request time, and is limited to 90 days.

Response:
`{ from, to, metrics: { totalLeads, outboundMessagesSubmitted, inboundReplies, interestedLeads, pendingApprovals, blockedActions } }`

Definitions: leads created in-range; outbound records with provider submission
confirmed in-range (not delivered); inbound messages received in-range; leads
currently marked interested and updated in-range; pending approval requests
created in-range; and audit events with outcome `Blocked` in-range.

---

## 2. Alerts

GET /api/alerts

Purpose:
Retrieve incoming email alerts requiring attention.

POST /api/alerts/:id/action

Purpose:
Approve, edit, dismiss or take over an alert.

Authentication: bearer access token, active tenant. Reads require
`conversations:read`; takeover requires `conversations:takeover`; other action
requests require `ai:replies:approve`.

Request: `{ action, finalReply? }`, where action is `approve`, `edit`,
`dismiss`, or `takeover`. The current Alert model has no direct immutable draft
association, so approve/edit are rejected with 409 until an exact association
can be established. Alert dismissal is rejected if the conversation has a
pending approval. Approval never sends email.

---

## 3. Incoming Email Webhook

POST /api/webhooks/email-inbound

Purpose:
Receive incoming emails from the configured email provider.

Important:
This is a backend webhook, not a normal frontend API.
The development simulator uses `POST /api/dev/inbound/simulate`, which is
available only when `NODE_ENV=development`, requires bearer auth and
`inbound:simulate`, and selects the only connected email account in the active
tenant. It persists through the inbound processor and does not call Gmail or
send email. Production Gmail Pub/Sub ingress is not implemented.

---

## 4. System Controls

POST /api/system/pause

Purpose:
Pause all outbound automated email sending.

GET /api/system/status

Purpose:
Retrieve the current system status.

Authentication: bearer access token, active tenant; `system:read` for status
and `system:control` for the currently disabled pause endpoint. Pause/resume
returns 409 until the product defines whether the shared flag affects outbound
delivery, follow-ups, and rules automation. No pause state can be changed yet.

---

## 5. Agent Rules

GET /api/rules

PUT /api/rules

Purpose:
Retrieve and update agent configuration and automation rules.

---

## 6. Lead Management

POST /api/leads/import

Purpose:
Import leads using CSV data.

Content-Type:
multipart/form-data

Exact upload field name:
PENDING BACKEND CONFIRMATION

---

## 7. Health

GET /api/health

Purpose:
Check backend availability.

## 8. Audit logs

GET /api/logs

Requires `audit:read` and an active tenant. Supports `from`, `to`, `event`,
`outcome`, `limit` (1-100), and an opaque keyset `cursor`. The response is
`{ logs, pagination: { limit, nextCursor } }`; raw metadata, IP address, user
agent, message bodies, and actor email are not returned.

## 9. Pipeline events

GET /api/events

Requires `pipeline:read` and an active tenant. Streams named `PIPELINE_TRACE`
events with an event ID and supports replay using `Last-Event-ID`. The stream
only exposes safe messages and allowlisted metadata; access tokens must remain
in the Authorization header.

---

## Frontend Development Rules

1. Never invent API endpoints.
2. Never invent response fields.
3. Keep API requests inside src/services/.
4. Keep TypeScript interfaces inside src/types/.
5. Use mock data until backend integration is ready.
6. Clearly separate mock services from real API services.
7. Handle loading, error and empty states.
8. Use UTC ISO timestamps.
9. Support pagination wherever required.
10. Follow the agreed API response and error formats.

---

## Pending Decisions

- Exact JSON response schemas.
- Alert action request and response.
- Pagination format.
- CSV upload field name and response.
- SSE endpoint and event format.
- Authentication requirements.
- Error response structure.
- Demo email simulator endpoint.