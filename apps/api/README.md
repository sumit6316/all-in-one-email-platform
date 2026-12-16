# Backend API

Standalone Express + TypeScript backend package for the All-in-One Email Platform. It is intentionally not an npm workspace member; install and run it from `apps/api` without changing the frontend package.

## Requirements

- Node.js 22.x
- npm 10 or later

## Setup

```sh
cd apps/api
npm install
```

Copy `.env.example` to `.env` and adjust values for your local environment. The example contains only safe local-development defaults.

Generate the Prisma 7 client after dependencies are installed:

```sh
npm run prisma:generate
```

Start the development server with automatic TypeScript reload:

```sh
npm run dev
```

The default server listens on `http://127.0.0.1:5000`. The existing Vite frontend runs on `http://localhost:5173`, which is the default allowed browser origin. Set `VITE_API_URL=http://127.0.0.1:5000` in the frontend's local environment when testing backend mode. No frontend files are modified; the lead list and import responses retain the existing frontend-compatible shapes.

## Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `NODE_ENV` | `development` | Runtime environment: `development`, `test`, or `production`. |
| `HOST` | `127.0.0.1` | Address on which the HTTP server listens. |
| `PORT` | `5000` | HTTP port, from 1 to 65535. |
| `CORS_ORIGINS` | `http://localhost:5173` | Comma-separated HTTP(S) origins allowed by CORS. |
| `LOG_LEVEL` | `info` | Pino log level: `fatal`, `error`, `warn`, `info`, `debug`, `trace`, or `silent`. |
| `JWT_ACCESS_SECRET` | None | Required signing secret for access tokens; use at least 32 characters of cryptographically random data. |
| `JWT_ACCESS_EXPIRES_IN` | `15m` | Access-token lifetime, expressed as a positive duration such as `15m` or `1h`. |
| `JWT_ISSUER` | `all-in-one-email-api` | JWT issuer claim expected during verification. |
| `JWT_AUDIENCE` | `all-in-one-email-web` | JWT audience claim expected during verification. |
| `REFRESH_TOKEN_EXPIRES_IN` | `30d` | Refresh-session lifetime. |
| `AUTH_COOKIE_NAME` | `aio_refresh` | Name of the HttpOnly refresh-token cookie. |
| `AUTH_CSRF_COOKIE_NAME` | `aio_csrf` | Name of the readable CSRF cookie paired with the `X-CSRF-Token` header. |
| `AUTH_COOKIE_DOMAIN` | None | Optional cookie domain; omit for host-only cookies. |
| `AUTH_COOKIE_PATH` | `/api/auth` | Path for the HttpOnly refresh cookie. |
| `AUTH_COOKIE_SECURE` | `false` | Set to `true` for HTTPS; required in production and with `SameSite=None`. |
| `AUTH_COOKIE_SAME_SITE` | `lax` | Cookie policy: `lax`, `strict`, or `none`. |
| `BCRYPT_ROUNDS` | `12` | bcrypt work factor, from 10 to 15. |
| `DATABASE_URL` | None | Neon pooled PostgreSQL connection URL used by the runtime through `@prisma/adapter-neon`. Required. |
| `DIRECT_URL` | None | Neon direct (non-pooled) PostgreSQL connection URL used only by Prisma CLI and migrations. Required. |
| `GOOGLE_CLIENT_ID` | None | Google OAuth web-client ID. Required only for Google account connection. |
| `GOOGLE_CLIENT_SECRET` | None | Google OAuth web-client secret. Required only for Google account connection. |
| `GOOGLE_REDIRECT_URI` | None | Exact callback URL registered in Google Cloud, for example `http://127.0.0.1:5000/api/email-accounts/google/callback`. |
| `TOKEN_ENCRYPTION_KEY` | None | Base64 encoding of a cryptographically random 32-byte AES-256 key. Required only for OAuth credential storage. |
| `TOKEN_ENCRYPTION_KEY_VERSION` | `v1` | Version label stored with encrypted credentials; use a new label for a controlled key rotation. |
| `EMBEDDING_API_KEY` | None | OpenAI API key used only for embedding operations. Keep separate from chat-model credentials; required only when creating/re-indexing knowledge or retrieving context. |
| `EMBEDDING_MODEL` | `text-embedding-3-small` | OpenAI embedding model. This schema stores exactly 1536 dimensions; select only a compatible model or perform a reviewed vector-dimension migration. |
| `GEMINI_API_KEY` | None | Optional Gemini API key for email intelligence and reply drafting. Sent in a request header and never logged. |
| `AI_INTELLIGENCE_MODEL` | `gemini-2.5-flash-lite` | Gemini model used only for inbound email analysis. |
| `AI_REPLY_DRAFT_MODEL` | `gemini-2.5-flash-lite` | Gemini model used only for reply drafting; independent of embedding configuration. |

Configuration is loaded from `apps/api/.env` and validated with Zod before the app starts. Invalid values stop startup with a message identifying the invalid setting. Set `HOST=0.0.0.0` only when the server must accept connections beyond the local machine.

Generate `JWT_ACCESS_SECRET` locally with a cryptographically secure random generator. Generate `TOKEN_ENCRYPTION_KEY` independently (for example, `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`). Do not reuse the JWT secret or database credentials, and do not commit secrets. Google OAuth variables may remain empty; unrelated API routes will still start, while Google OAuth requests return a safe `503` configuration message.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run the TypeScript server with Node.js 22 watch mode and built-in type stripping. |
| `npm run build` | Compile `src` to Node.js ESM in `dist`. |
| `npm start` | Run the compiled production server. |
| `npm run typecheck` | Typecheck application and test sources without emitting files. |
| `npm test` | Run the Node.js test-runner tests with built-in TypeScript type stripping. |
| `npm run db:check` | Run a read-only `SELECT 1` connectivity check against Neon using the runtime Prisma/Neon configuration. |
| `npm run prisma:validate` | Validate `prisma/schema.prisma` and `prisma.config.ts` without connecting or changing the database. |
| `npm run prisma:generate` | Generate the custom Prisma 7 client in `src/generated/prisma`. |
| `npm run prisma:migrate -- --name <name>` | Create and apply a migration after explicit database-migration approval. This command is not run automatically. |

The PostgreSQL lead integration scenarios run as part of `npm test` only when `LEADS_TEST_DATABASE_URL` and `LEADS_TEST_DATABASE_ACKNOWLEDGED=isolated` are set. The test URL must use a separate host from `DATABASE_URL` and a database name ending in `_test`. The isolated database must already have the required schema and `Lead_active_tenant_emailNormalized_uidx` partial unique index; the test verifies the index before writing test rows and does not migrate or reset the database. Without this explicit opt-in, the scenarios are skipped.

Production-style local run:

```sh
npm run build
npm start
```

## Database connectivity verification

After configuring `DATABASE_URL` in `apps/api/.env`, run:

```sh
npm run db:check
```

This executes a read-only `SELECT 1` through the existing Prisma Neon adapter and prints only success or failure. It does not create or modify database objects or contents.

## Prisma setup

Prisma 7 uses the `prisma-client` generator and a custom ESM output directory at `src/generated/prisma`. The runtime uses `DATABASE_URL` with Neon serverless pooling through `@prisma/adapter-neon`. The Prisma CLI uses `DIRECT_URL` from `prisma.config.ts` for migrations and other database operations.

The Prisma schema contains the existing authentication, lead, email-account, and conversation domain models. The Gmail integration adds only the approved Google credential/state and account-message association fields; inbound processing adds an optional conversation provider-thread ID and account-scoped thread uniqueness. It does not add duplicate domain models. These schema changes have not been applied to any database.

Migration workflow:

```sh
npm run prisma:validate
npm run prisma:generate
npm run prisma:migrate -- --name <migration_name>
```

Do not run migration commands until the exact migration has been explained and explicitly approved. Migrations may change database state. Never run `prisma migrate reset` or destructive database commands.

## Architecture

- `src/config/env.ts` loads package-local dotenv configuration and validates environment values.
- `src/app.ts` constructs an Express application, applies Helmet, request logging, CORS, and bounded JSON parsing, then mounts the health route and centralized 404/error handlers.
- `src/server.ts` binds the HTTP server and handles `SIGINT`/`SIGTERM` graceful shutdown.
- `src/middleware/request-logger.ts` uses Pino HTTP logging with request IDs and avoids logging authorization or cookie headers.
- `src/middleware/error-handler.ts` returns JSON errors compatible with frontend error extraction (`message` and `error`).
- `src/routes/health.routes.ts` implements the liveness and database readiness endpoints.
- `src/routes/auth.routes.ts` exposes the authentication and tenant-selection endpoints; persistence is isolated behind `src/auth/auth.repository.ts`.
- `src/modules/leads/` implements tenant-scoped lead CRUD, search, pagination, and import workflows.
- `src/modules/email-accounts/` implements tenant-scoped Google OAuth, encrypted credential handling, and read-only Gmail thread synchronization.
- `src/modules/outbound-emails/` submits only approved reply drafts through Gmail, with tenant-scoped pause/suppression checks, idempotent claims, and uncertain-submission reconciliation.
- `src/modules/conversations/` implements the tenant-scoped inbox, conversation details and history, status, assignment, takeover, and alert APIs.
- `src/modules/knowledge-base/` implements bounded document ingestion, versioned knowledge approval, embedding generation, and tenant-scoped hybrid retrieval.

The Prisma schema contains the product-domain models. The backend implements authentication, lead management, Gmail account synchronization, internal inbound-message persistence, tenant-scoped knowledge retrieval, AI email intelligence and reply drafting, and human approval. Redis/BullMQ and LangGraph.js are not introduced.

## Authentication and authorization

The full endpoint behavior, request/response shapes, cookie/CSRF requirements, role mapping, default-deny policy, and security notes are documented in [docs/AUTHENTICATION_AND_AUTHORIZATION.md](../../docs/AUTHENTICATION_AND_AUTHORIZATION.md).

Authentication endpoints are mounted under `/api/auth`:

- `POST /register`, `POST /login`, `POST /refresh`, and `POST /logout`
- `GET /me` and `GET /tenants` (Bearer access token required)
- `POST /tenant/select` (Bearer access token and an active tenant membership required)

Registration and login require an allowed `Origin`. Refresh and logout additionally require the CSRF cookie and matching `X-CSRF-Token` header. Refresh tokens are only returned in HttpOnly cookies; do not copy them into application storage or logs.

The current Prisma schema has not been applied to a database. This repository currently has no Prisma migration history, so a migration baseline must be agreed before deploying the schema. Do not run `prisma migrate` or `db push` against a database until the migration has been reviewed and explicitly approved.

## Lead management

The lead API is mounted at `/api/leads`. Every route requires a valid access token, an active tenant membership, and the route-specific permission. Tenant IDs are derived from the verified access-token context; request tenant fields are rejected.

| Method and path | Permission | Behavior |
| --- | --- | --- |
| `GET /api/leads` | `leads:read` | Lists active leads with `page`, `limit` (default/maximum 100), `q`, `status`, `source`, `sortBy`, and `sortOrder` query parameters. |
| `POST /api/leads` | `leads:create` | Creates a lead. |
| `GET /api/leads/:leadId` | `leads:read` | Retrieves an active lead within the selected tenant. |
| `PATCH /api/leads/:leadId` | `leads:update` | Updates an active lead. |
| `DELETE /api/leads/:leadId` | `leads:delete` | Soft-deletes a lead. |
| `POST /api/leads/import` | `leads:import` | Imports JSON `{ "leads": [...] }`, or CSV supplied as `text/csv`. |

The list response is `{ "leads": [...], "pagination": { "page", "limit", "total", "totalPages" } }`, preserving the frontend's accepted `{ leads }` shape. Import responses preserve the frontend contract: `imported`, `skipped`, `invalid`, `total`, and one-based `results`.

Email addresses are trimmed and lowercased. Duplicate active emails are detected per tenant; deleted leads are excluded, and imported `unsubscribed`/`bounced` leads are not reactivated. Import batches and row outcomes are persisted through `LeadImport` and `LeadImportRow`; invalid and duplicate rows do not prevent valid rows from importing.

The lead permission keys are `leads:read`, `leads:create`, `leads:update`, `leads:delete`, and `leads:import`. No role grants were added. Existing roles remain default-deny until an authorized administrator provisions these exact keys through an approved process.

The Prisma `Lead` model does not itself declare a unique active-email constraint. The repository checks duplicates in PostgreSQL Serializable transactions and retries serialization/unique conflicts, but this code does not add a database index or migration. A database-level partial unique index on `(tenantId, emailNormalized) WHERE deletedAt IS NULL` would be needed to protect against writers that bypass this repository; review and approve that schema change separately. No migration is run by this implementation.

## Gmail account integration

The Gmail module uses a single Google authorization-code flow for consumer Gmail and Google Workspace users. It uses normal per-user consent only; domain-wide delegation is not implemented. Enable the Gmail API in the Google Cloud project, configure an OAuth web client, and register the exact `GOOGLE_REDIRECT_URI`. An explicit user action at the connect endpoint requests `openid`, `email`, `profile`, `https://www.googleapis.com/auth/gmail.readonly`, and `https://www.googleapis.com/auth/gmail.send`. A previously connected read-only account is not silently upgraded; the user must start the connect flow again and grant send access before sending is available.

Google OAuth configuration is optional at API startup. Set the following in the local `apps/api/.env` before connecting an account:

```dotenv
GOOGLE_CLIENT_ID=your-web-client-id
GOOGLE_CLIENT_SECRET=your-web-client-secret
GOOGLE_REDIRECT_URI=http://127.0.0.1:5000/api/email-accounts/google/callback
TOKEN_ENCRYPTION_KEY=base64-encoded-random-32-byte-key
TOKEN_ENCRYPTION_KEY_VERSION=v1
```

The `TOKEN_ENCRYPTION_KEY` value above is a description, not a usable key. Generate a real key locally and keep it in a secrets manager or an untracked `.env`. Never use the sample text as a key.

Endpoints:

| Method and path | Permission | Behavior |
| --- | --- | --- |
| `GET /api/email-accounts` | `email-accounts:read` | Lists Gmail accounts in the active tenant; credentials are never included. |
| `GET /api/email-accounts/:id` | `email-accounts:read` | Gets one account in the active tenant. |
| `GET /api/email-accounts/google/connect` | `email-accounts:connect` | Returns `{ "authorizationUrl": "..." }` for Google consent. |
| `GET /api/email-accounts/google/callback` | Bound OAuth state | Validates and consumes the stored state, exchanges the code, verifies Google identity, and returns `{ "emailAccount": ... }`. |
| `POST /api/email-accounts/:id/sync` | `email-accounts:sync` | Imports one Gmail message page grouped by thread; the response indicates whether another page is available. |
| `DELETE /api/email-accounts/:id` | `email-accounts:disconnect` | Disconnects the account locally and requests Google token revocation. |

The authorization URL uses a cryptographically random, short-lived, single-use state, nonce, and PKCE challenge, and requests incremental consent while retaining previously granted scopes. The state record is bound to the initiating tenant and refresh session; the callback rechecks session validity, active membership, and `email-accounts:connect`. User, session, and tenant values are never taken from callback query parameters. Google ID-token signature, issuer, audience, expiry, verified email, and nonce are checked. Workspace classification uses the verified `hd` claim; an email suffix alone is not sufficient. A verified Gmail address may be classified as consumer; other accounts without a verified hosted-domain claim are `unknown`.

Access and refresh tokens and OAuth PKCE verifiers are encrypted with AES-256-GCM and authenticated associated data. Credential key version is stored with each ciphertext. Only the current configured key version is available to this process; rotating the key requires a planned re-encryption procedure while the old key is still available. Do not replace the key in production without that procedure. Confirmed `invalid_grant` or Gmail API authorization failure marks the account for reconnection and clears locally stored credentials. Disconnect clears local tokens even if Google revocation cannot be confirmed; in that case the API returns a safe error and the user may revoke access in their Google account settings.

Gmail message content is treated as untrusted input. The sync stores message text and metadata only, does not fetch attachments, and links a lead only when a normalized participant address exactly matches an active lead in the same tenant. The sync endpoint processes at most 100 message references per call and reports continuation; repeated pages are idempotent per tenant/account/provider message ID. The current implementation does not use Gmail History API or push notifications.

The permission keys are `email-accounts:read`, `email-accounts:connect`, `email-accounts:sync`, and `email-accounts:disconnect`. No roles receive these permissions automatically; authorization remains default-deny. Proposed grants for a later, separately approved provisioning step:

| Role | Proposed permissions |
| --- | --- |
| Owner | read, connect, sync, disconnect |
| Administrator | read, connect, sync, disconnect |
| Manager | read, connect, sync |
| Member | read |

The app's current registration flow creates an owner role with an empty permission list. Provision these keys only through an approved tenant-role initialization/admin process; this Gmail implementation does not grant them.

## Outbound Gmail sending engine

Outbound sends are initiated only for an existing `OutboundMessage` whose exact immutable `DraftVersion` has an approved `ApprovalRequest`. Sending does not accept a client-supplied recipient, subject, or body. The send transaction revalidates approval/hash integrity, the newest inbound message, active human takeover, conversation/account ownership, tenant `SystemControl`, email suppression, current email classification, and any matching `IntentRule` escalation immediately before claiming the message. Gmail receives a plain-text MIME reply with thread headers and a deterministic RFC Message-ID. Attachments, HTML bodies, CC, and BCC are not supported by the current models/API.

| Method and path | Permission | Behavior |
| --- | --- | --- |
| `GET /api/outbound/messages` | `outbound:read` | Tenant-scoped status list; supports `page`, `limit`, `status`, and `conversationId`. Message bodies and credentials are omitted. |
| `GET /api/outbound/messages/:messageId` | `outbound:read` | Gets one tenant-scoped send-status record. |
| `POST /api/outbound/messages/:messageId/send` | `outbound:send` | Claims an approved message once and submits it to Gmail. Send an empty JSON object `{}`. |
| `POST /api/outbound/messages/:messageId/retry` | `outbound:retry` | Manually retries a provider-confirmed rate-limited submission after its `Retry-After` delay; at most three retries. |
| `POST /api/outbound/messages/:messageId/reconcile` | `outbound:reconcile` | Searches Gmail Sent for the deterministic Message-ID and resolves a stale/uncertain submission without resending. |

The send result means Gmail accepted the message for submission (`provider_submitted`); it does not claim delivery. A confirmed Gmail 429 is recorded as `retry_pending`. Network timeouts, server errors, and malformed send responses are recorded as `submission_unknown`; these are never automatically resent. If the database is unavailable while recording provider acceptance, the row can remain `sending`; reconciliation converts a claim older than two minutes to `submission_unknown` and searches for its deterministic Message-ID. If Gmail search has not indexed the message yet, the status remains uncertain and must not be retried blindly.

The OAuth connect endpoint now explicitly requests Gmail send consent. Existing stored `gmail.readonly` credentials are not modified unless a user starts and completes that OAuth flow. If send scope is absent, the API returns a safe reconnect/re-consent error before making a send request. OAuth credentials remain encrypted and are never included in send responses or audit metadata.

All four permission keys are new and default-deny: `outbound:read`, `outbound:send`, `outbound:retry`, and `outbound:reconcile`. No role receives them automatically. Suggested grants for a separately approved tenant-role change:

| Role | Proposed permissions |
| --- | --- |
| Owner | read, send, retry, reconcile |
| Administrator | read, send, retry, reconcile |
| Manager | read, send |
| Member | read |

This is a proposal only; the application does not grant these keys. A send also requires a tenant `SystemControl` row with `state = running` and `sendingPaused = false`; a missing control row fails closed. No pause-management API is included in this phase, so operators must provision/control that existing model through an approved administrative process. Suppression checks and audit events are written transactionally with outbound state changes. Audit metadata contains only safe status codes and provider message IDs, never email bodies or credentials.

The module reuses the existing Prisma models (`OutboundMessage`, `ApprovalRequest`, `DraftVersion`, `EmailMessage`, `Conversation`, `EmailAccount`, `HumanTakeover`, `SystemControl`, `SuppressionEntry`, `SuppressionCheck`, and `AuditLog`). No Prisma schema change, migration, `db push`, or database write is part of this phase. Unit tests use mocked Gmail responses; they do not send real email or connect to a database.

## Knowledge base and retrieval

The knowledge API is mounted at `/api/knowledge-base`. It reuses `KnowledgeBaseEntry` and adds versioned revisions and vectorized chunks; no email generation, classification, or automatic response is included. All routes require authentication, an active selected-tenant membership, and the exact permission below. Tenant IDs are derived from verified request context; request tenant fields are rejected.

| Method and path | Permission | Behavior |
| --- | --- | --- |
| `GET /api/knowledge-base` | `knowledge:read` | Paginated source list with `page`, `limit`, `q`, `category`, `sourceType`, and current `approvalStatus` filters. |
| `POST /api/knowledge-base` | `knowledge:create` | Creates a manual source. JSON: `{ "title", "category", "content", "sourceType": "manual" }`. A repeated source returns the existing source. |
| `POST /api/knowledge-base/faqs` | `knowledge:create` | Creates a FAQ from `{ "title", "category", "question", "answer" }`. |
| `POST /api/knowledge-base/websites` | `knowledge:create` | Creates a website source from `{ "title", "category", "sourceUrl", "content" }`; source URLs must be HTTPS and omit credentials, query strings, and fragments. The server does not fetch or crawl URLs. |
| `POST /api/knowledge-base/documents?title=...&category=...` | `knowledge:create` | Ingests a raw PDF, DOCX, or UTF-8 TXT request body (matching `Content-Type`, maximum 5 MiB). |
| `GET /api/knowledge-base/:entryId` | `knowledge:read` | Returns source details and up to 100 revision metadata records. |
| `PATCH /api/knowledge-base/:entryId` | `knowledge:update` | Revises title/category/content, creating a new draft version that must be approved. |
| `DELETE /api/knowledge-base/:entryId` | `knowledge:delete` | Archives the source; does not physically delete revision/chunk history. |
| `POST /api/knowledge-base/:entryId/ingest` | `knowledge:create` | Adds a new version from a raw PDF, DOCX, or TXT request body. |
| `POST /api/knowledge-base/:entryId/website` | `knowledge:create` | Ingests operator-supplied `{ "sourceUrl": "https://...", "content": "..." }`; optional title/category replace current metadata. The server does not fetch or crawl URLs. |
| `POST /api/knowledge-base/:entryId/submit` | `knowledge:submit` | Submits the current draft/rejected revision for review. |
| `POST /api/knowledge-base/:entryId/approve` | `knowledge:approve` | Approves a pending revision only after all chunks have valid embeddings. |
| `POST /api/knowledge-base/:entryId/reject` | `knowledge:approve` | Rejects a pending revision. |
| `POST /api/knowledge-base/:entryId/reindex` | `knowledge:update` | Regenerates vectors for the current version without changing its approval or version. |
| `POST /api/knowledge-base/retrieve` | `knowledge:retrieve` | JSON `{ "query", "limit": 5, "minimumSimilarity": 0.3 }`; returns approved current-version chunks with source citations and scores. |

Source types are `manual`, `faq`, `pdf`, `docx`, `txt`, and `website`; categories are the existing `KnowledgeBaseCategory` enum. Approval states are `draft -> pending -> approved|rejected`, with rejected content allowed to be re-submitted. Any content/metadata revision starts as `draft`; older revisions remain available for history but are excluded from retrieval. Duplicate source identity is SHA-256 of source type, source URL, and normalized content, scoped by tenant; a transaction advisory lock prevents concurrent duplicate source creation.

Text is normalized with Unicode NFKC, chunked by `KNOWLEDGE_CHUNK_SIZE` (default 2,400 characters) with `KNOWLEDGE_CHUNK_OVERLAP` (default 240), and capped at 500 chunks. The chunk size is configurable from 100 to 6,000; overlap must be smaller than the chunk size. PDF extraction is text-only (no OCR) and limited to 5 MiB, 120 pages, and 500,000 extracted characters. DOCX extraction reads only `word/document.xml`, validates ZIP entry sizes, and does not unpack files to disk. Uploads are never stored as files. Website ingestion accepts content from an authenticated operator and strips markup; it does not make outbound HTTP requests, follow redirects, or crawl arbitrary hosts.

The embedding adapter is separate from any chat-model configuration. By default it calls OpenAI `text-embedding-3-small` with 1536 dimensions; `EMBEDDING_API_KEY` is optional at startup and required only for embedding/retrieval operations. Embedding sends source chunks and retrieval queries to OpenAI, so configure data processing and retention controls appropriately. Provider failures do not expose response bodies or credentials. Retrieved text is explicitly marked `sourceTrust: "untrusted"`; this module does not interpret document instructions or generate answers. When no result passes semantic or lexical relevance checks, the response sets `noRelevantContext: true` and returns an empty `results` array.

Retrieval uses pgvector cosine similarity plus PostgreSQL full-text rank. Its SQL always scopes chunks/revisions/entries by the authenticated tenant, and requires the parent entry to be active, its current version to match, and both entry and revision approval to be approved. It does not retrieve stale, pending, rejected, archived, or cross-tenant content. Citations contain the persisted source title/type/URL, entry/revision identifiers, version, and PDF page locator where available; no citation is synthesized.

Permissions are `knowledge:read`, `knowledge:create`, `knowledge:update`, `knowledge:delete`, `knowledge:submit`, `knowledge:approve`, and `knowledge:retrieve`. Authorization is default-deny and no grants were made. This is a **proposed role matrix only**:

| Role | Proposed permissions |
| --- | --- |
| Owner | All seven knowledge permissions |
| Administrator | All seven knowledge permissions |
| Manager | read, create, update, delete, submit, retrieve |
| Member | read, retrieve |

### Approved Prisma design and unapplied database SQL

The approved Prisma changes add `KnowledgeBaseEntry.currentVersion`, `KnowledgeSourceType` and `KnowledgeApprovalStatus`, immutable `KnowledgeBaseRevision` snapshots, and tenant-qualified `KnowledgeBaseChunk` rows with `embedding Unsupported("vector(1536)")?`. The revision/chunk foreign keys include `tenantId`; uniqueness prevents duplicate versions and chunk ordinals within a revision.

Neon currently documents pgvector as available across plans. This implementation has **not** checked whether it is enabled in any configured Neon database. Before any database rollout, review the migration against that database and explicitly approve it. The SQL below is a design reference, not a command that has been run:

```sql
CREATE EXTENSION IF NOT EXISTS vector;
ALTER TABLE "KnowledgeBaseEntry"
  ADD COLUMN "currentVersion" INTEGER NOT NULL DEFAULT 1;

CREATE TYPE "KnowledgeSourceType" AS ENUM ('manual', 'faq', 'pdf', 'docx', 'txt', 'website');
CREATE TYPE "KnowledgeApprovalStatus" AS ENUM ('draft', 'pending', 'approved', 'rejected');

CREATE TABLE "KnowledgeBaseRevision" (
  "id" UUID PRIMARY KEY,
  "tenantId" UUID NOT NULL REFERENCES "Tenant" ("id") ON DELETE CASCADE,
  "entryId" UUID NOT NULL,
  "version" INTEGER NOT NULL CHECK ("version" > 0),
  "title" VARCHAR(200) NOT NULL,
  "category" "KnowledgeBaseCategory" NOT NULL,
  "content" TEXT NOT NULL,
  "sourceType" "KnowledgeSourceType" NOT NULL,
  "sourceUrl" VARCHAR(2048),
  "sourceChecksum" CHAR(64),
  "embeddingModel" VARCHAR(200),
  "approvalStatus" "KnowledgeApprovalStatus" NOT NULL DEFAULT 'draft',
  "approvedByMembershipId" UUID,
  "approvedAt" TIMESTAMPTZ,
  "createdByMembershipId" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE ("tenantId", "id"),
  UNIQUE ("tenantId", "entryId", "version"),
  FOREIGN KEY ("tenantId", "entryId") REFERENCES "KnowledgeBaseEntry" ("tenantId", "id") ON DELETE CASCADE,
  FOREIGN KEY ("tenantId", "approvedByMembershipId") REFERENCES "Membership" ("tenantId", "id") ON DELETE RESTRICT,
  FOREIGN KEY ("tenantId", "createdByMembershipId") REFERENCES "Membership" ("tenantId", "id") ON DELETE RESTRICT,
  CHECK (("approvalStatus" = 'approved' AND "approvedByMembershipId" IS NOT NULL AND "approvedAt" IS NOT NULL)
      OR ("approvalStatus" <> 'approved' AND "approvedByMembershipId" IS NULL AND "approvedAt" IS NULL))
);

CREATE TABLE "KnowledgeBaseChunk" (
  "id" UUID PRIMARY KEY,
  "tenantId" UUID NOT NULL REFERENCES "Tenant" ("id") ON DELETE CASCADE,
  "revisionId" UUID NOT NULL,
  "ordinal" INTEGER NOT NULL CHECK ("ordinal" >= 0),
  "content" TEXT NOT NULL,
  "sourceLocator" VARCHAR(255),
  "embedding" vector(1536),
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE ("tenantId", "id"),
  UNIQUE ("tenantId", "revisionId", "ordinal"),
  FOREIGN KEY ("tenantId", "revisionId") REFERENCES "KnowledgeBaseRevision" ("tenantId", "id") ON DELETE CASCADE
);

INSERT INTO "KnowledgeBaseRevision" (
  "id", "tenantId", "entryId", "version", "title", "category", "content",
  "sourceType", "approvalStatus", "approvedByMembershipId", "approvedAt", "createdAt"
)
SELECT gen_random_uuid(), e."tenantId", e."id", e."currentVersion", e."title",
       e."category", e."content", 'manual',
       CASE WHEN e."approved"
                  AND e."approvedByMembershipId" IS NOT NULL
                  AND e."approvedAt" IS NOT NULL
            THEN 'approved'::"KnowledgeApprovalStatus"
            ELSE 'draft'::"KnowledgeApprovalStatus" END,
       CASE WHEN e."approved"
                  AND e."approvedByMembershipId" IS NOT NULL
                  AND e."approvedAt" IS NOT NULL
            THEN e."approvedByMembershipId" ELSE NULL END,
       CASE WHEN e."approved"
                  AND e."approvedByMembershipId" IS NOT NULL
                  AND e."approvedAt" IS NOT NULL
            THEN e."approvedAt" ELSE NULL END,
       e."createdAt"
FROM "KnowledgeBaseEntry" e;

CREATE INDEX "KnowledgeBaseRevision_tenant_entry_status_idx"
  ON "KnowledgeBaseRevision" ("tenantId", "entryId", "approvalStatus", "version");
CREATE INDEX "KnowledgeBaseChunk_tenant_revision_idx"
  ON "KnowledgeBaseChunk" ("tenantId", "revisionId");
CREATE INDEX "KnowledgeBaseChunk_embedding_hnsw_idx"
  ON "KnowledgeBaseChunk" USING hnsw ("embedding" vector_cosine_ops);
CREATE INDEX "KnowledgeBaseChunk_content_fts_idx"
  ON "KnowledgeBaseChunk" USING gin (to_tsvector('english', "content"));
```

The HNSW index accelerates cosine search and GIN accelerates lexical matching; tenant-qualified foreign keys/predicates enforce isolation. Existing sources are backfilled as manual revision 1 without chunks; they must be re-indexed before retrieval. Legacy records whose `approved` flag lacks either approver membership or approval timestamp are backfilled as drafts, so they require the normal review workflow before retrieval. The extension, DDL, backfill, and indexes remain unapplied. Do not run `prisma migrate`, `prisma db push`, or SQL against Neon as part of this phase.

## Conversation management

The conversation API is mounted at `/api/conversations`. It uses the existing `Conversation`, `EmailMessage`, `Lead`, `EmailAccount`, `Alert`, `HumanTakeover`, `Membership`, and `AuditLog` models. `GET /api/conversations` retains the frontend inbox response contract: `{ "conversations": [...], "pagination": {...} }`; each conversation includes a `messages` array containing only a truncated latest-message preview. Full message history is available through the separately paginated endpoint.

| Method and path | Permission | Behavior |
| --- | --- | --- |
| `GET /api/conversations` | `conversations:read` | Tenant-scoped inbox with pagination, text search, status, intent, urgency, lead, assignee, takeover, date range, and stable sorting filters. |
| `GET /api/conversations/:conversationId` | `conversations:read` | Conversation, lead, email account, active takeover, and safe alert details. |
| `GET /api/conversations/:conversationId/messages` | `conversations:read` | Chronological, paginated message history with plain-text bodies; HTML is not executed or rendered. |
| `GET /api/conversations/:conversationId/alerts` | `conversations:read` | Safe alert status, intent, urgency, timestamps, and resolver identity. |
| `PATCH /api/conversations/:conversationId/status` | `conversations:update` | Changes status using the transition rules below and writes an audit record. |
| `PATCH /api/conversations/:conversationId/assignment` | `conversations:assign` | Assigns to an active membership in the same active tenant, or accepts `{ "membershipId": null }` to unassign; the change is audited. |
| `POST /api/conversations/:conversationId/takeover` | `conversations:takeover` | Starts a human takeover and audits the actor. A repeated active takeover returns `409`. |
| `POST /api/conversations/:conversationId/release` | `conversations:takeover` | Ends the active takeover and audits the resolving actor. A release without an active takeover returns `409`. |

All endpoints require authentication, an active selected-tenant membership, and the exact permission shown. Tenant identity is derived from verified authentication context; tenant IDs in request data are rejected. Repository reads, writes, membership checks, and related records are scoped to that tenant. State changes and their audit records are committed in the same transaction. The active membership, user, and tenant are rechecked at write time. Human takeover performs no AI response, automatic release, or outbound email action.

Conversation status values are the schema enum `open`, `needs_review`, and `closed`. The explicitly approved transitions are `open -> needs_review|closed`, `needs_review -> open|closed`, and `closed -> open|needs_review`; setting the current status is an idempotent no-op. Entering `closed` sets `closedAt`; leaving it clears `closedAt`. Takeover sets `humanTakeover=true`, status `needs_review`, and review status `taken_over`, and resolves pending alerts as `taken_over`. Release ends the active takeover, sets `humanTakeover=false` and review status `needs_review`, and leaves the conversation status as `needs_review`.

The schema change required for tenant-safe assignment adds nullable `Conversation.assignedMembershipId`, a tenant-qualified foreign key to `Membership(tenantId, id)`, and an index on `(tenantId, assignedMembershipId, updatedAt)`. This is present in the Prisma schema/client but has not been applied to a database. There is no resolver-membership field on `HumanTakeover`; release actor and timestamp are instead captured in the audit record and existing `endedAt`.

The application serializes takeover actions by locking the tenant-scoped conversation row. For database-level protection against other writers that do not use this repository, the separately approved deployment index is:

```sql
CREATE UNIQUE INDEX "HumanTakeover_one_active_per_conversation_uidx"
  ON "HumanTakeover" ("tenantId", "conversationId")
  WHERE "status" = 'active';
```

No migration has been created or executed for this index. The index must be reviewed and included in a reviewed migration before deployment; do not apply it directly or run `prisma db push`.

Permission keys are `conversations:read`, `conversations:update`, `conversations:assign`, and `conversations:takeover`. Authorization remains default-deny and no permission grants were made. The following is a **proposed role matrix only**, not an implemented policy:

| Role | Proposed permissions |
| --- | --- |
| Owner | All four conversation permissions |
| Administrator | All four conversation permissions |
| Manager | All four conversation permissions |
| Member | `conversations:read` |

The opt-in PostgreSQL integration test is `tests/conversations.postgres.integration.test.ts`. It runs only when `CONVERSATIONS_TEST_DATABASE_URL` points to a loopback-hosted PostgreSQL database whose name ends in `_test` and `CONVERSATIONS_TEST_DATABASE_ACKNOWLEDGED=isolated`. The database must already contain the current schema; the test does not migrate or reset it. Without those explicit settings the test is skipped.

## Inbound email processing

Gmail synchronization sends normalized thread messages to the internal `src/modules/inbound-emails/` service. There is intentionally no public ingestion route or webhook: messages are accepted only from trusted backend account context, and tenant/account ownership plus connected status are rechecked in the persistence transaction. No frontend or email-sending behavior is included.

The processor normalizes sender and recipient addresses, stores plain-text bodies as untrusted content, ignores raw HTML, and accepts only opaque references for `bodyHtmlRef`. Provider metadata is allowlisted before being recorded in the associated audit event. Lead association uses exact normalized participant addresses in the same tenant; otherwise the conversation's lead remains null. Conversation matching uses tenant, email account, and provider thread ID.

Idempotency uses the existing unique `EmailMessage` key `(tenantId, emailAccountId, providerMessageId)`. Conversation matching additionally requires the approved nullable `Conversation.providerThreadId` field and unique `(tenantId, emailAccountId, providerThreadId)` constraint. The schema/client changes have not been migrated to a database. Apply them only through an explicitly reviewed migration; no migration is run by this implementation.

The inbound PostgreSQL integration scenarios run only when `INBOUND_EMAIL_TEST_DATABASE_URL` and `INBOUND_EMAIL_TEST_DATABASE_ACKNOWLEDGED=isolated` are set. The test URL must use a different host than `DATABASE_URL` and a database name ending in `_test`. Its database must already have the current schema; the test does not migrate or reset it. Without this explicit opt-in, those scenarios are skipped.

## AI email intelligence (Phase A)

The intelligence module classifies an inbound message through a replaceable provider interface and stores validated results in the existing `AiExecution` and `PipelineEvent` models. `AiExecution` records the message, model, input hash, status and timestamps; a classification pipeline event stores the structured result, provider and prompt version. A tenant-scoped deterministic correlation ID and transaction advisory lock prevent duplicate calls for the same message/model/prompt version. Explicit re-analysis creates a new history entry. No Prisma model or database migration is added for this phase.

| Method and path | Permission | Behavior |
| --- | --- | --- |
| `POST /api/ai/intelligence/analyze/:messageId` | `ai:intelligence:run` | Analyzes an inbound message in the active tenant. Returns `{ "analysis": ..., "processing": false }`, or `202` while an identical analysis is already running. |
| `GET /api/ai/intelligence/conversations/:conversationId?page=1&limit=25` | `ai:intelligence:read` | Paginated analysis history for the selected tenant and conversation. |
| `GET /api/ai/intelligence/:analysisId` | `ai:intelligence:read` | Retrieves one tenant-scoped analysis result. |
| `POST /api/ai/intelligence/:analysisId/reanalyze` | `ai:intelligence:run` | Explicitly starts a new analysis for the original inbound message. |

Results contain intent (`meeting_request`, `faq`, `objection`, `angry_legal`, `unknown`), sentiment, urgency, lead intent, evidence-backed extracted entities, escalation, confidence, explanation, provider/model, prompt version and fallback status. The service independently forces escalation for `angry_legal`, `unknown`, explicit human-assistance/escalation requests and detected legal-risk language; model output cannot disable these rules. Escalations update the conversation for human review and create a pending alert. Active human takeover prevents automated conversation-state changes.

Gemini is configured separately from OpenAI embeddings:

| Variable | Default | Description |
| --- | --- | --- |
| `GEMINI_API_KEY` | unset | Optional API key; required for live classification. It is sent in a request header and never logged. |
| `AI_INTELLIGENCE_MODEL` | `gemini-2.5-flash-lite` | Gemini classification model. |

The provider has a 20-second request timeout, at most one transient retry, a 2,000-token output limit and a bounded 12,000-character input. Zod validates its JSON; entity evidence must occur in the source message. Provider/configuration failures return a conservative `unknown` fallback, persist a safe error code, and require human review. They do not expose provider response bodies or email content. No reply is sent or drafted in this phase.

Permissions are `ai:intelligence:read` and `ai:intelligence:run`. Authorization remains default-deny; no role grants were made. Proposed role policy for a separately approved provisioning step:

| Role | Proposed permissions |
| --- | --- |
| Owner | read, run |
| Administrator | read, run |
| Manager | read, run |
| Member | read |

The unit tests mock the classifier and repository. No AI intelligence PostgreSQL integration test is enabled in this phase. The existing schema has not been applied to a database, so the `AiExecution`/`PipelineEvent` tables and all other pending project schema changes must be included in an approved migration before deployment.

## AI reply drafting (Phase B)

Reply drafting uses a replaceable Gemini provider and the existing, tenant-scoped `KnowledgeRetrievalService`. Only approved knowledge chunks are supplied to generation. Source chunk IDs returned by the model are checked against actual retrieval results; citations are built from those trusted results, not from model-generated URLs or titles. If retrieval has no relevant context, the API explicitly returns `no_relevant_context` and does not ask the model to invent an answer or persist a draft.

Drafting is blocked for closed or human-review conversations, active human takeover, mandatory escalation, missing current intelligence, disconnected accounts, or a stale inbound message. A transaction rechecks these conditions immediately before persistence. Drafts are immutable `DraftVersion` rows with a SHA-256 hash and exact source inbound-message provenance. A matching draft is saved as `EmailMessage` and `OutboundMessage` with status `draft`; generation never submits or sends email. Provider failures persist only a safe error code and do not return provider response bodies or email content.

| Method and path | Permission | Behavior |
| --- | --- | --- |
| `POST /api/ai/replies/conversations/:conversationId/draft` | `ai:replies:create` | Generate and persist a draft. JSON body: `{ "tone": "professional" }`; supported tones are `professional`, `friendly`, `concise`, and `formal`. |
| `POST /api/ai/replies/conversations/:conversationId/regenerate` | `ai:replies:create` | Explicitly generate a new immutable version. |
| `GET /api/ai/replies/conversations/:conversationId?page=1&limit=25` | `ai:replies:read` | Paginated conversation draft history. |
| `GET /api/ai/replies/:draftId` | `ai:replies:read` | Retrieves one tenant-scoped draft. |
| `GET /api/ai/replies/:draftId/versions?page=1&limit=25` | `ai:replies:read` | Retrieves paginated immutable versions for that conversation. |

When no approved source is sufficiently relevant, the generation endpoint responds with `status: "no_relevant_context"`, `draft: null`, and `knowledgeContext.noRelevantContext: true`. A provider failure returns a safe service error; it does not persist a placeholder or success-shaped fallback.

## Human approval and review (Phase C)

Approval uses the existing `ApprovalRequest`, `DraftVersion`, `OutboundMessage`, `EmailMessage`, and `AuditLog` models. Each review decision is tenant-scoped, verifies an active membership, locks the conversation, rechecks the latest inbound message, takeover and escalation state, and verifies the immutable draft hash. Requesting changes creates a new `human_edit` draft version and a new pending approval; the prior version is never modified. Approval only marks the exact draft version `approved`; no endpoint sends or schedules email.

| Method and path | Permission | Behavior |
| --- | --- | --- |
| `GET /api/ai/approvals?status=pending&page=1&limit=25` | `ai:replies:review` | Paginated review queue; defaults to pending requests. |
| `GET /api/ai/approvals/:approvalId` | `ai:replies:review` | Retrieves draft, recipient, conversation and decision metadata without OAuth credentials. |
| `POST /api/ai/approvals/drafts/:draftId/submit` | `ai:replies:submit` | Submits an eligible immutable draft for human review. |
| `POST /api/ai/approvals/:approvalId/approve` | `ai:replies:approve` | Approves the exact verified hash; does not send email. |
| `POST /api/ai/approvals/:approvalId/dismiss` | `ai:replies:approve` | Rejects and cancels the unsent draft. |
| `POST /api/ai/approvals/:approvalId/request-changes` | `ai:replies:approve` | Creates a new immutable human-edited version and a new pending approval. Body: `{ "subject": "...", "bodyText": "..." }`. |

The permissions `ai:replies:create`, `ai:replies:read`, `ai:replies:review`, `ai:replies:submit`, and `ai:replies:approve` remain default-deny. No role grants were made; an administrator must provision these keys through the separately approved role-management process.

## Inbound AI workflow (Phase D)

After Gmail synchronization persists a newly-created latest inbound message, the backend schedules classification, approved-knowledge retrieval, reply drafting and submission to the human review queue without delaying the sync response. Escalated/unknown messages and conversations with no relevant approved knowledge stop before drafting. Automatic execution is enabled only when the authenticated member already has `ai:intelligence:run`, `ai:replies:create`, and `ai:replies:submit`; missing permissions never get bypassed. Review approval remains a separate human action and does not send email.

| Method and path | Permission | Behavior |
| --- | --- | --- |
| `POST /api/ai/workflows/messages/:messageId/retry` | `ai:intelligence:run`, `ai:replies:create`, `ai:replies:submit` | Schedules a controlled re-analysis and workflow retry; returns `202`. |

Failures are recorded with safe stage and error codes in `AiExecution`, `PipelineEvent`, and `AuditLog`; email content, provider response bodies and credentials are excluded. This scheduler is in-process, not a durable queue: a process shutdown can interrupt scheduled work. Authorized users can retry explicitly through the endpoint above; no queue service is added in this phase.

### Approved, unapplied draft-provenance schema design

The approved Prisma changes add nullable `DraftVersion.sourceMessageId` with a tenant-qualified foreign key to `EmailMessage(tenantId,id)`. The approved hash constraint is scoped to `(tenantId, conversationId, sourceMessageId, draftHash)`, so identical content can be attached to a different inbound message without allowing duplicate content versions for the same source. Existing versions remain valid with a null source message. The Prisma schema/client has been updated and validated, but no database migration or database write has been executed.

Proposed SQL design only (not executed):

```sql
ALTER TABLE "DraftVersion"
  ADD COLUMN "sourceMessageId" UUID;

ALTER TABLE "DraftVersion"
  ADD CONSTRAINT "DraftVersion_tenantId_sourceMessageId_fkey"
  FOREIGN KEY ("tenantId", "sourceMessageId")
  REFERENCES "EmailMessage" ("tenantId", "id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

CREATE INDEX "DraftVersion_tenantId_sourceMessageId_createdAt_idx"
  ON "DraftVersion" ("tenantId", "sourceMessageId", "createdAt");

DROP INDEX "DraftVersion_tenantId_conversationId_draftHash_key";

CREATE UNIQUE INDEX "DraftVersion_tenantId_conversationId_sourceMessageId_draftHash_key"
  ON "DraftVersion" ("tenantId", "conversationId", "sourceMessageId", "draftHash");
```

Review the generated migration against the target database before applying it. Never run the migration or `prisma db push` without explicit approval.

The reply drafting and approval unit tests use mocked providers and repositories. No live Gemini, OpenAI, Neon, or PostgreSQL service is needed for ordinary tests. No role grants or frontend changes are part of these phases.

## Health endpoint

`GET /api/health`

Successful response (`200 OK`):

```json
{
  "status": "ok",
  "timestamp": "2026-12-15T08:50:00.000Z"
}
```

`timestamp` is generated per request as a UTC ISO-8601 timestamp. Unknown routes return `404` JSON, while unhandled server errors return `500` JSON without exposing internal error details.

`GET /api/health/db`

Returns `200 OK` with:

```json
{
  "status": "ok",
  "database": "connected"
}
```

or `503 Service Unavailable` with:

```json
{
  "status": "unavailable",
  "database": "disconnected"
}
```

The database endpoint does not expose connection strings, credentials, or internal database error details.

## Security precautions

- Keep `apps/api/.env` and all `.env.*` files except `.env.example` out of Git.
- Never commit Neon credentials or print connection strings.
- The repository's `.gitignore` ignores `.env` and environment-specific `.env.*` files.
- Use separate database credentials for development and production where possible.
- Prefer the Neon pooled `DATABASE_URL` for runtime queries and direct `DIRECT_URL` only for migration/CLI operations.
- Keep Google client secrets and the AES key in a secret manager or untracked environment file. Do not reuse JWT signing keys for encryption.
- The API logger records only the URL path, not OAuth callback query parameters. Configure any reverse proxy or hosting access logs to omit or redact query strings for the Google callback as well.
- OAuth callback and token exchange code, tokens, state values, and PKCE verifiers must never be logged or returned to the frontend.

## Follow-up automation

Follow-up sequences are tenant-scoped and configured through `/api/follow-ups`. A tenant may have one active sequence at a time. Each sequence stores a bounded list of `delayMinutes` steps (15 minutes through 365 days), a maximum of 10 follow-ups, optional conversation/lead conditions, optional business-hour windows, and an optional IANA time-zone override. Update the tenant default with `PATCH /api/follow-ups/settings`; it defaults to `UTC`. Existing scheduled UTC timestamps are not rewritten when time-zone settings change.

### API

All endpoints require an authenticated user and active tenant membership. Tenant IDs are derived from verified request context.

| Method | Path | Permission |
|---|---|---|
| POST | `/api/follow-ups/sequences` | `followups:create` |
| GET | `/api/follow-ups/sequences` | `followups:read` |
| GET | `/api/follow-ups/sequences/:id` | `followups:read` |
| PATCH | `/api/follow-ups/sequences/:id` | `followups:update` |
| DELETE | `/api/follow-ups/sequences/:id` | `followups:delete` |
| POST | `/api/follow-ups/sequences/:id/activate` | `followups:manage` |
| POST | `/api/follow-ups/sequences/:id/deactivate` | `followups:manage` |
| PATCH | `/api/follow-ups/settings` | `followups:manage` |
| GET | `/api/follow-ups/scheduled` | `followups:read` |
| GET | `/api/follow-ups/conversations/:conversationId` | `followups:read` |
| GET | `/api/follow-ups/history` | `followups:read` |
| POST | `/api/follow-ups/:id/cancel` | `followups:cancel` |
| POST | `/api/follow-ups/:id/reschedule` | `followups:manage` |

`DELETE` deactivates/archives the sequence and cancels its pending jobs; it does not physically delete history. Updating an active sequence increments its version and cancels outstanding jobs from the old version. Use ISO 8601 timestamps with an explicit UTC offset for manual rescheduling.

### Scheduling and execution

The outbound repository creates the next durable `FollowUp` record in the same database transaction that records Gmail acceptance. An initial outbound starts step 1; each accepted follow-up schedules the next configured step. Unaccepted or uncertain outbound messages do not advance a sequence. Duplicate triggers are protected by tenant-qualified unique keys.

The API server runs a PostgreSQL polling worker. Jobs are persisted in the database, claimed with `FOR UPDATE SKIP LOCKED`, and carry a five-minute lease so another instance can recover work after a process crash. This uses no in-memory-only schedule, Redis, or BullMQ. The worker first rechecks tenant, sequence version, conversation state, latest inbound activity, human takeover, connected account, suppression, and tenant `SystemControl`. A paused tenant is deferred; a suspended tenant or newly ineligible conversation is cancelled.

Business-hour windows use ISO weekdays (`1` = Monday through `7` = Sunday) and `HH:mm` local times. Time-zone calculations use IANA identifiers and UTC timestamps; the worker scans real UTC instants, so daylight-saving transitions do not assume the server time zone.

When due, the worker calls the existing AI reply-drafting service with recent conversation context and approved retrieval context, creates an immutable draft, and submits it to the existing approval workflow. If no approved knowledge is sufficiently relevant, the job is retried a bounded number of times and then fails without sending. The worker sends only after it observes approval for the exact draft through the existing approval record. Rejection, cancellation, or expiry cancels the follow-up.

All sends go through the existing outbound engine, including Gmail scope checks, current approval/hash validation, tenant pause, takeover, latest inbound, suppression, and provider reconciliation checks. Provider rate-limit retries follow the existing bounded outbound retry policy. An uncertain Gmail result is marked `submission_unknown`; it is never blindly resent. A reply, conversation closure, takeover, account disconnect, sequence deactivation, tenant suspension, or suppression cancels pending work. A provider call already in flight cannot be recalled after Gmail accepts it; the outbound engine performs the final eligibility check before submission.

### Permissions and deployment

The API does not grant permissions automatically. Configure these keys explicitly in tenant roles:

- Sequence/configuration: `followups:create`, `followups:read`, `followups:update`, `followups:delete`, `followups:manage`, `followups:cancel`.
- The sequence creator’s active membership must also have `ai:replies:create`, `ai:replies:submit`, and `outbound:send` for worker execution. Automatic provider retries additionally require `outbound:retry`.
- A separate authorized reviewer needs `ai:replies:approve`.

The default-deny role system remains authoritative; missing permissions cause the job to fail safely. The worker acts as the sequence creator and does not create a service-account permission bypass.

### Database changes and testing

The Prisma schema now defines `FollowUpSequence`, the tenant default time zone, durable job status/lease fields on `FollowUp`, and tenant-qualified relations/unique indexes. These are schema-source changes only. No migration, `db push`, SQL, or database connection was run. The database must be backed up and an isolated migration reviewed and approved before deployment; do not start the follow-up worker against a database that has not been migrated.

Run unit tests with `npm test`; follow-up time-zone and approval-gating tests use local mocks and do not send email or require PostgreSQL. PostgreSQL integration tests remain opt-in and must use an isolated test database.
