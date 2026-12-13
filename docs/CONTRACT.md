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

Response schema:
PENDING BACKEND CONFIRMATION

---

## 2. Alerts

GET /api/alerts

Purpose:
Retrieve incoming email alerts requiring attention.

POST /api/alerts/:id/action

Purpose:
Approve, edit, dismiss or take over an alert.

Request schema:
PENDING BACKEND CONFIRMATION

---

## 3. Incoming Email Webhook

POST /api/webhooks/email-inbound

Purpose:
Receive incoming emails from the configured email provider.

Important:
This is a backend webhook, not a normal frontend API.
The frontend simulator must use a separately agreed demo mechanism.

---

## 4. System Controls

POST /api/system/pause

Purpose:
Pause all outbound automated email sending.

GET /api/system/status

Purpose:
Retrieve the current system status.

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