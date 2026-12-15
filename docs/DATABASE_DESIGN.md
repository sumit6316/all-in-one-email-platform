# POSCIG All-in-One Email Platform - Database Design

## 1. Scope

This document defines the PostgreSQL database architecture for the POSCIG All-in-One Email Platform MVP and later phases. It is a design-only document. It does not add Prisma models, migrations, database objects, or application changes.

PostgreSQL is the durable source of truth for tenants, leads, conversations, messages, approvals, send state, configuration, audit records, and follow-up state. Redis and BullMQ are the background-processing layer for scheduling, retries, queues, leases, and worker coordination; they are not durable sources of truth. PostgreSQL remains authoritative when queue state and database state differ.

The existing frontend API contracts in `FRONTEND_HANDOFF.md`, `docs/CONTRACT.md`, and `apps/web/src/services/api.ts` remain unchanged.

## 2. Core requirements

- Human approval is required before outbound sending.
- `angry_legal` and `unknown` intents always escalate to human review.
- Human takeover prevents AI response generation and outbound sending for a conversation.
- Global pause prevents outbound sending.
- Suppression is checked immediately before every send.
- Inbound replies cancel pending follow-ups for the matching conversation and lead.
- Important operator and system actions are audit logged.
- Inbound email and retrieved content are untrusted input.
- AI must not invent pricing, guarantees, partnerships, commitments, or unsupported company facts.
- Every tenant-owned record is isolated by tenant.

## 3. Assumptions

- [ASSUMED] A tenant is a workspace or organization.
- [ASSUMED] Authentication and authorization are implemented outside this database-design phase. The MVP persists users, roles, and memberships.
- [ASSUMED] A tenant may connect more than one email account.
- [ASSUMED] Provider credentials and OAuth secrets are stored in a secret manager or encrypted integration vault, not in PostgreSQL.
- [ASSUMED] Provider-specific account IDs and webhook payload formats remain provider integration details and are not authentication secrets.
- [ASSUMED] Human approval authorizes a particular immutable draft for provider submission.
- [ASSUMED] Follow-ups use PostgreSQL state plus BullMQ execution. BullMQ is not the source of truth.
- [ASSUMED] Pipeline events have 90-day default retention.
- [ASSUMED] Audit records have 24-month default retention plus legal-hold support.
- [ASSUMED] Soft deletion is used for leads and configuration records where historical auditability is required.

## 4. Implementation phases

### 4.1 MVP-required entities

| Entity | Purpose |
| --- | --- |
| Tenant | Workspace boundary |
| User | Human operator identity |
| Role | Permission set |
| Membership | User-role assignment in a tenant |
| EmailAccount | Sending mailbox metadata |
| Lead | Prospect and normalized email |
| LeadImport | Lead-import batch |
| LeadImportRow | Row-level import result |
| SuppressionEntry | Tenant-level send block |
| SuppressionCheck | Send-time suppression evidence |
| Conversation | Email thread state |
| EmailMessage | Inbound/outbound message record |
| DraftVersion | Immutable draft content and hash |
| OutboundMessage | Send state and provider reconciliation |
| Alert | Human-review queue item |
| ApprovalRequest | Approval of one immutable draft |
| HumanTakeover | Conversation-level human control |
| SystemControl | Tenant-wide global pause |
| IntentRule | Server-enforced intent policy |
| KnowledgeBaseEntry | Approved source-of-truth facts |
| AiExecution | Classification/drafting execution |
| PipelineEvent | Pipeline/SSE trace |
| AuditLog | Append-only action and security history |
| FollowUp | Durable scheduled-follow-up state |
| ProviderWebhookReceipt | Inbound provider event deduplication and processing |

### 4.2 Later-phase entities

| Entity | Reason |
| --- | --- |
| AutomationRule | Tenant automation policy beyond MVP intent rules |
| ConversationProviderThread | Provider-specific thread mapping |
| SendAttempt | Individual provider submission attempt history |
| ProviderDeliveryEvent | Provider delivery, bounce, complaint, and read events |
| Notification | User notifications |

### 4.3 Optional/future entities

| Entity | Reason |
| --- | --- |
| SendingDomain | Domain deliverability data |
| DashboardMetricSnapshot | Precomputed aggregate reporting |
| DataRetentionPolicy | Per-tenant retention and legal hold |
| WebhookEndpoint | Generic signed provider endpoints |
| ApiCredential | API credential metadata |

These entities must not be implemented until their product workflow is approved.

## 5. Design principles

1. Every tenant-owned table contains `tenantId`.
2. A tenant-owned row references another row from the same tenant.
3. Composite foreign keys are preferred for tenant relationships.
4. Every tenant-scoped unique constraint includes `tenantId`.
5. PostgreSQL owns send approvals, final state, follow-up state, and audit facts.
6. BullMQ owns execution timing and retries, but workers reconcile PostgreSQL state.
7. The AI draft is immutable after creation.
8. A human approval binds to one `DraftVersion` and cannot be reused after editing.
9. Provider submission is idempotent and reconciliation is required.
10. Inbound and retrieved content is untrusted.
11. Audit rows are append-only and do not contain secrets or raw credential material.

## 6. Common fields

Unless a table states otherwise:

| Field | Type | Purpose |
| --- | --- | --- |
| `id` | UUID | Primary key |
| `tenantId` | UUID | Tenant partition |
| `createdAt` | TIMESTAMPTZ | UTC creation time |
| `updatedAt` | TIMESTAMPTZ | UTC mutation time |

All generated IDs and timestamps should be UTC.

## 7. Tenant isolation and composite keys

### 7.1 Composite foreign key pattern

Tenant-owned child tables should use a tenant-qualified foreign key. A relationship is recommended as:

```sql
FOREIGN KEY (tenantId, leadId)
REFERENCES "Lead"(tenantId, id);
```

The parent must also have a unique composite key:

```sql
UNIQUE (tenantId, id)
```

Practical composite relationships include:

- Conversation -> Lead
- EmailMessage -> Conversation
- EmailMessage -> Lead
- OutboundMessage -> Conversation
- OutboundMessage -> EmailMessage
- OutboundMessage -> EmailAccount
- DraftVersion -> Conversation
- ApprovalRequest -> OutboundMessage
- ApprovalRequest -> DraftVersion
- Alert -> Conversation
- HumanTakeover -> Conversation
- FollowUp -> Conversation and Lead
- AuditLog -> Actor, Lead, Conversation, or OutboundMessage

This prevents cross-tenant identifiers from linking records even if application code accidentally supplies the wrong tenant.

### 7.2 Tenant-scoped uniqueness

Use tenant-qualified uniqueness, including:

- `(tenantId, slug)` for tenant-local names where applicable
- `(tenantId, normalizedEmail)` for leads
- `(tenantId, provider, normalizedEmail)` for email accounts
- `(tenantId, provider, providerEventId)` for webhook receipts
- `(tenantId, providerThreadId)` for provider thread mapping
- `(tenantId, emailAccountId, providerMessageId)` for provider messages
- `(tenantId, emailAccountId, providerSubmissionId)` for provider submission identifiers
- `(tenantId, idempotencyKey)` for send operations
- `(tenantId, intent)` for intent rules
- `(tenantId, normalizedEmail, type, active)` for active suppression

Every future migration must verify composite uniqueness and composite foreign keys are not omitted.

## 8. Entity definitions

### 8.1 Tenant

| Field | Type | Constraints |
| --- | --- | --- |
| `id` | UUID | PK |
| `name` | VARCHAR(200) | Not null |
| `slug` | VARCHAR(80) | Unique, not null |
| `status` | enum `active`, `suspended`, `deleted` | Not null |
| `createdAt` | TIMESTAMPTZ | Not null |
| `updatedAt` | TIMESTAMPTZ | Not null |

Indexes: unique `slug`; `(status, createdAt)`.

### 8.2 User

| Field | Type | Constraints |
| --- | --- | --- |
| `id` | UUID | PK |
| `emailNormalized` | VARCHAR(320) | Unique globally, not null |
| `name` | VARCHAR(200) | Not null |
| `status` | enum `active`, `disabled`, `deleted` | Not null |
| `createdAt` | TIMESTAMPTZ | Not null |
| `updatedAt` | TIMESTAMPTZ | Not null |

The user identity is separate from tenant membership. A user may belong to multiple tenants.

### 8.3 Role

| Field | Type | Constraints |
| --- | --- | --- |
| `id` | UUID | PK |
| `tenantId` | UUID | FK Tenant, nullable only for system roles |
| `name` | VARCHAR(100) | Not null |
| `systemRole` | BOOLEAN | Not null |
| `permissions` | JSONB | Not null |
| `createdAt` | TIMESTAMPTZ | Not null |
| `updatedAt` | TIMESTAMPTZ | Not null |

Role uniqueness is resolved as follows:

- Tenant roles: unique `(tenantId, name)`.
- System roles: unique `name` with `tenantId IS NULL`.
- A role may not have `systemRole=true` and a non-null `tenantId`.
- A row may not have `systemRole=false` and a null `tenantId`.
- System roles are global permission templates and are not assignable to tenant Membership records.
- The MVP assigns only tenant-owned roles (`tenantId IS NOT NULL`, `systemRole=false`) to memberships.
- A database trigger or service-authority constraint must reject any Membership whose role is a system role.

This requires two partial unique indexes:

```sql
CREATE UNIQUE INDEX role_tenant_name_unique
ON "Role"(tenantId, name)
WHERE tenantId IS NOT NULL;

CREATE UNIQUE INDEX role_system_name_unique
ON "Role"(name)
WHERE tenantId IS NULL AND systemRole = true;
```

Initial tenant roles are assumed to include `owner`, `admin`, `operator`, and `viewer`.

### 8.4 Membership

| Field | Type | Constraints |
| --- | --- | --- |
| `id` | UUID | PK |
| `tenantId` | UUID | FK Tenant, not null |
| `userId` | UUID | FK User, not null |
| `roleId` | UUID | Tenant-role FK, not null |
| `status` | enum `active`, `invited`, `disabled` | Not null |
| `createdAt` | TIMESTAMPTZ | Not null |
| `updatedAt` | TIMESTAMPTZ | Not null |

Unique `(tenantId, userId)`. This means the MVP permits exactly one role per user per tenant.

Index `(tenantId, roleId)` and `(tenantId, status)`.

For tenant-owned roles, the composite foreign key is:

```sql
FOREIGN KEY (tenantId, roleId)
REFERENCES "Role"(tenantId, id);
```

The parent Role relation must use `UNIQUE (tenantId, id)`. Because system roles have `tenantId IS NULL`, they cannot satisfy this tenant composite foreign key and are therefore not assignable through Membership.

As defense in depth, a Membership trigger or constraint must also reject `Role.systemRole=true` and must reject `Role.tenantId IS DISTINCT FROM Membership.tenantId`.

Tenant membership is the authorization boundary. Authentication implementation details are not stored here.

### 8.5 EmailAccount

| Field | Type | Constraints |
| --- | --- | --- |
| `id` | UUID | PK |
| `tenantId` | UUID | FK Tenant, not null |
| `provider` | enum `gmail`, `outlook`, `smtp`, `other` | Not null |
| `emailNormalized` | VARCHAR(320) | Not null |
| `displayName` | VARCHAR(200) | Nullable |
| `externalAccountId` | VARCHAR(255) | Nullable |
| `secretRef` | VARCHAR(500) | Nullable secret-manager reference |
| `status` | enum `connected`, `disconnected`, `error`, `disabled` | Not null |
| `syncCursor` | TEXT | Nullable |
| `lastSyncedAt` | TIMESTAMPTZ | Nullable |
| `createdAt` | TIMESTAMPTZ | Not null |
| `updatedAt` | TIMESTAMPTZ | Not null |

Unique `(tenantId, provider, emailNormalized)`. Index `(tenantId, status)` and `(tenantId, provider, externalAccountId)`.

OAuth secrets, refresh tokens, cryptographic keys, and provider app credentials are not database fields. The database stores only opaque `secretRef` and non-sensitive provider account metadata.

### 8.6 ProviderWebhookReceipt

| Field | Type | Constraints |
| --- | --- | --- |
| `id` | UUID | PK |
| `tenantId` | UUID | FK Tenant, not null |
| `emailAccountId` | UUID | Tenant-qualified FK, nullable |
| `provider` | VARCHAR(50) | Not null |
| `providerEventId` | VARCHAR(255) | Not null |
| `signatureValid` | BOOLEAN | Nullable |
| `receivedAt` | TIMESTAMPTZ | Not null |
| `firstAttemptAt` | TIMESTAMPTZ | Nullable |
| `nextRetryAt` | TIMESTAMPTZ | Nullable |
| `leaseOwner` | VARCHAR(100) | Nullable |
| `leaseUntil` | TIMESTAMPTZ | Nullable |
| `attemptCount` | INTEGER | Not null, default 0 |
| `maxAttempts` | INTEGER | Not null |
| `processingStatus` | enum `received`, `processing`, `accepted`, `rejected`, `retry_pending`, `failed`, `dead_lettered` | Not null |
| `processedAt` | TIMESTAMPTZ | Nullable |
| `lastErrorCode` | VARCHAR(100) | Nullable |
| `lastErrorAt` | TIMESTAMPTZ | Nullable |
| `payloadHash` | CHAR(64) | Not null |
| `payloadRef` | VARCHAR(500) | Nullable |

Unique `(tenantId, provider, providerEventId)`. Index `(tenantId, processingStatus, nextRetryAt)`, `(tenantId, leaseUntil)`, and `(tenantId, receivedAt)`.

Processing rules:

- `attemptCount` increments only when a durable processing attempt begins.
- `leaseOwner` and `leaseUntil` are used to prevent concurrent replay.
- An expired lease may be reclaimed only under an atomic update.
- Transient failures use `retry_pending` and `nextRetryAt`.
- Permanent validation failures use `rejected`.
- Unrecoverable processing exhaustion uses `dead_lettered`.
- Raw provider payload access is restricted; it is untrusted and never rendered as instructions.

### 8.7 Lead

| Field | Type | Constraints |
| --- | --- | --- |
| `id` | UUID | PK |
| `tenantId` | UUID | FK Tenant, not null |
| `name` | VARCHAR(200) | Not null |
| `emailNormalized` | VARCHAR(320) | Not null |
| `company` | VARCHAR(200) | Not null |
| `role` | VARCHAR(150) | Nullable |
| `status` | enum `new`, `contacted`, `replied`, `interested`, `unsubscribed`, `bounced` | Not null |
| `source` | VARCHAR(100) | Nullable |
| `lastActivityAt` | TIMESTAMPTZ | Not null |
| `deletedAt` | TIMESTAMPTZ | Nullable |
| `createdAt` | TIMESTAMPTZ | Not null |
| `updatedAt` | TIMESTAMPTZ | Not null |

Indexes:

- `(tenantId, status, lastActivityAt)`
- `(tenantId, company)`
- `(tenantId, deletedAt)`

The partial unique active-lead index is described in Section 13.

### 8.8 LeadImport and LeadImportRow

`LeadImport` fields: tenant, importer user, source name/type, status, row counts, timestamps.

`LeadImportRow` fields:

| Field | Type | Constraints |
| --- | --- | --- |
| `id` | UUID | PK |
| `tenantId` | UUID | Tenant-qualified FK |
| `leadImportId` | UUID | Tenant-qualified FK |
| `rowNumber` | INTEGER | Not null |
| `rawEmail` | VARCHAR(320) | Nullable |
| `normalizedEmail` | VARCHAR(320) | Nullable |
| `status` | enum `imported`, `skipped`, `invalid` | Not null |
| `reason` | VARCHAR(500) | Nullable |
| `leadId` | UUID | Tenant-qualified FK, nullable |
| `createdAt` | TIMESTAMPTZ | Not null |

`rawEmail` is nullable because missing and malformed input must remain auditable. Unique `(leadImportId, rowNumber)` and tenant indexes.

### 8.9 Suppression

`SuppressionEntry`: tenant, optional lead, normalized email, type, reason, source, active flag, creator, expiry.

Unique active suppression is a partial unique index on `(tenantId, emailNormalized, type) WHERE active=true`. The send-time check uses the exact normalized recipient and active, non-expired records.

`SuppressionCheck`: tenant, outbound message, normalized recipient, allowed/blocked result, matched suppression ID, checked time.

### 8.10 Conversation and EmailMessage

`Conversation` retains lead/account references, subject, status, review status, intent, confidence, urgency, reason, summary, draft reply, human takeover, timestamps, and close state.

Composite tenant foreign keys are required for lead and email account.

Indexes:

- `(tenantId, status, updatedAt)`
- `(tenantId, reviewStatus, updatedAt)`
- `(tenantId, humanTakeover, updatedAt)`
- `(tenantId, leadId, updatedAt)`
- `(tenantId, intent, urgency, updatedAt)`

`EmailMessage` stores direction, normalized sender/recipient, subject, text and content reference, provider identifiers, untrusted flag, send/receive time, and status.

Inbound content must set `untrustedContent=true`. Provider IDs use tenant-scoped partial uniqueness where supplied.

### 8.11 DraftVersion

The draft is immutable and cannot be edited in place.

| Field | Type | Constraints |
| --- | --- | --- |
| `id` | UUID | PK |
| `tenantId` | UUID | Tenant-qualified FK |
| `conversationId` | UUID | Tenant-qualified FK |
| `versionNumber` | INTEGER | Not null |
| `bodyText` | TEXT | Not null |
| `bodyHtmlRef` | VARCHAR(500) | Nullable |
| `subject` | VARCHAR(998) | Not null |
| `draftHash` | CHAR(64) | SHA-256 of canonical subject/body/content metadata |
| `source` | enum `ai`, `human_edit`, `template` | Not null |
| `createdByMembershipId` | UUID | Nullable tenant-qualified Membership FK |
| `createdAt` | TIMESTAMPTZ | Not null |

Unique `(tenantId, conversationId, versionNumber)` and `(tenantId, conversationId, draftHash)`.

Editing creates a new `DraftVersion`; it does not update an existing row. A new version invalidates any existing pending approval for the old draft.

Immutable DraftVersion enforcement requires both privileges and database behavior:

- The application runtime role must not receive `UPDATE` or `DELETE` privileges on `DraftVersion`.
- `INSERT` privileges remain allowed for creating the next immutable version.
- A BEFORE UPDATE OR DELETE trigger on `DraftVersion` raises an exception for every update or delete, including direct SQL and ORM writes.

Example trigger contract:

```sql
CREATE FUNCTION prevent_draft_version_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'DraftVersion rows are immutable';
END;
$$;

CREATE TRIGGER draft_version_immutable
BEFORE UPDATE OR DELETE ON "DraftVersion"
FOR EACH ROW EXECUTE FUNCTION prevent_draft_version_mutation();
```

Retention or tenant deletion must use an approved archival/anonymization workflow outside direct updates or deletes. The trigger prevents ordinary and accidental mutation by any database role that has access to the table.

`leadId` and `emailAccountId` are intentionally omitted because the draft belongs to a conversation, and lead/account ownership is derived through the conversation and its tenant-qualified foreign keys. Composite foreign keys must require:

- `(tenantId, conversationId)` to match the same tenant conversation.
- Any future lead/account field must match the lead/account already owned by that conversation.

### 8.12 OutboundMessage

| Field | Type | Constraints |
| --- | --- | --- |
| `id` | UUID | PK |
| `tenantId` | UUID | Tenant-qualified FK |
| `conversationId` | UUID | Tenant-qualified FK |
| `emailMessageId` | UUID | Tenant-qualified FK |
| `draftVersionId` | UUID | Tenant-qualified FK, unique |
| `emailAccountId` | UUID | Tenant-qualified FK |
| `recipientEmailNormalized` | VARCHAR(320) | Not null |
| `status` | enum | See sending state machine |
| `providerMessageId` | VARCHAR(255) | Nullable |
| `providerSubmissionId` | VARCHAR(255) | Nullable |
| `idempotencyKey` | VARCHAR(255) | Not null |
| `submittedAt` | TIMESTAMPTZ | Nullable |
| `deliveredAt` | TIMESTAMPTZ | Nullable |
| `lastProviderResponseCode` | VARCHAR(100) | Nullable |
| `submissionUnknownAt` | TIMESTAMPTZ | Nullable |
| `retryPendingAt` | TIMESTAMPTZ | Nullable |
| `nextRetryAt` | TIMESTAMPTZ | Nullable |
| `retryCount` | INTEGER | Not null, default 0 |
| `blockedReason` | VARCHAR(100) | Nullable |
| `cancelledAt` | TIMESTAMPTZ | Nullable |
| `createdAt` | TIMESTAMPTZ | Not null |
| `updatedAt` | TIMESTAMPTZ | Not null |

Unique `(tenantId, idempotencyKey)`.

Provider identifiers use account/provider scope:

- Unique `(tenantId, emailAccountId, providerMessageId)` for non-null `providerMessageId`.
- Unique `(tenantId, emailAccountId, providerSubmissionId)` for non-null `providerSubmissionId`.

These require partial unique indexes with provider IDs explicitly filtered as non-null. Provider delivery identity must not be globally unique across unrelated accounts or tenants.

The MVP uses exactly one `OutboundMessage` per `DraftVersion`. `OutboundMessage.draftVersionId` is unique, so retrying or reconciliation mutates the same send record rather than creating another outbound message.

### 8.13 Outbound sending states

States:

- `draft`
- `pending_approval`
- `approved`
- `blocked`
- `sending`
- `submission_unknown`
- `retry_pending`
- `provider_submitted`
- `delivered`
- `failed`
- `cancelled`

State transitions:

- `draft -> pending_approval`
- `pending_approval -> approved | blocked | cancelled`
- `approved -> sending | blocked | cancelled`
- `sending -> provider_submitted | submission_unknown | retry_pending | failed`
- `submission_unknown -> provider_submitted | retry_pending | failed`
- `retry_pending -> sending | cancelled`
- `provider_submitted -> delivered | failed`

No transition may skip approval. `provider_submitted` means the provider acknowledged receipt. `delivered` requires provider delivery evidence.

Row-level PostgreSQL CHECK constraints may enforce:

- the enum/status value
- field values that are required or forbidden for a state
- for example, `deliveredAt IS NOT NULL` only when status is `delivered`
- provider submission IDs are not required for every pre-submission state

PostgreSQL CHECK constraints do not validate the old and new state together. For MVP, old-to-new transitions are enforced by backend services using transactions and conditional updates.

Example transition pattern:

```sql
UPDATE "OutboundMessage"
SET status = 'sending', updatedAt = now()
WHERE tenantId = $1
  AND id = $2
  AND status = 'approved';
```

The update must inspect `rowCount = 1`; zero updated rows means the transition was lost or invalid and the worker must not submit to the provider.

Another example:

```sql
UPDATE "OutboundMessage"
SET status = 'submission_unknown',
    submissionUnknownAt = now(),
    updatedAt = now()
WHERE tenantId = $1
  AND id = $2
  AND status = 'sending';
```

Provider reconciliation uses the same pattern. The worker may transition only the currently expected state; a provider acknowledgement cannot overwrite a newer terminal state. The backend also performs the contextual policy guards.

A database trigger may be added in a later migration to validate every old-to-new transition, but the MVP does not rely on a trigger for send state transitions.

Provider submission rules:

- Every send has a tenant-scoped idempotency key.
- The provider receives the same key for the immutable draft.
- A worker transitions `approved -> sending` atomically.
- Provider acknowledgements transition to `provider_submitted`.
- Missing acknowledgement or ambiguous network failure transitions to `submission_unknown`.
- `submission_unknown` jobs reconcile provider status using the idempotency/provider submission ID.
- Only reconciliation or a provider-verified non-duplicate result may transition from `submission_unknown`.
- Transient provider failures use `retry_pending`; BullMQ retries are expendable and PostgreSQL remains authoritative.
- Permanent failures use `failed`.
- Editing creates a new draft and new send attempt; it never mutates an old approval or provider submission.

### 8.14 Alert

Stores tenant, conversation, lead, status, intent, confidence, urgency, reason, preview, draft, receive/resolution timestamps, and resolving actor.

At most one pending alert per tenant/conversation is enforced with a partial unique index.

### 8.15 ApprovalRequest

| Field | Type | Constraints |
| --- | --- | --- |
| `id` | UUID | PK |
| `tenantId` | UUID | Tenant-qualified FK |
| `conversationId` | UUID | Tenant-qualified FK |
| `outboundMessageId` | UUID | Tenant-qualified FK |
| `draftVersionId` | UUID | Tenant-qualified FK |
| `status` | enum `pending`, `approved`, `rejected`, `cancelled`, `expired` | Not null |
| `action` | enum `approve`, `edit`, `dismiss` | Nullable |
| `approvedDraftHash` | CHAR(64) | Required only after approval |
| `requestedByMembershipId` | UUID | Nullable tenant-qualified Membership FK |
| `decidedByMembershipId` | UUID | Nullable tenant-qualified Membership FK |
| `decidedAt` | TIMESTAMPTZ | Nullable |
| `expiresAt` | TIMESTAMPTZ | Nullable |
| `createdAt` | TIMESTAMPTZ | Not null |
| `updatedAt` | TIMESTAMPTZ | Not null |

Unique `(tenantId, outboundMessageId, draftVersionId)`.

The terms are distinct:

- `ApprovalRequest.status = approved` means the human approved the exact immutable draft. It remains the authorization record even after the outbound send later enters `sending`, `provider_submitted`, or a terminal state.
- `OutboundMessage` is eligible for sending only while it is in `approved` and all policy guards pass: the outbound message references the same draft hash, the conversation has no active human takeover, global pause is false, and no active suppression blocks the recipient.
- The atomic `approved -> sending` transition consumes the eligible state, so the backend first verifies the approval and guards, then conditionally updates the outbound message from `approved` to `sending`. After that transition, the approval remains approved but the outbound message is no longer considered eligible for sending because its status is `sending`.

Editing creates a new draft version and cancels or expires the old approval.

The MVP one-to-one relationship is enforced as follows:

- `ApprovalRequest.outboundMessageId` is unique.
- `ApprovalRequest.draftVersionId` is unique.
- `OutboundMessage.draftVersionId` is unique.
- The parent `OutboundMessage` has `UNIQUE (tenantId, id, draftVersionId)`.
- `ApprovalRequest` uses `(tenantId, outboundMessageId, draftVersionId)` as a composite foreign key to `OutboundMessage(tenantId, id, draftVersionId)`.
- `ApprovalRequest.draftVersionId` also uses a tenant-qualified foreign key to `DraftVersion(tenantId,id)`.

These constraints allow at most one approval for one outbound message and one approval for one draft version. They prevent an approval from referencing an outbound message and draft version that do not belong together.

The database enforces the hash shape and approval-state invariant:

```sql
CHECK (
  approvedDraftHash IS NULL
  OR (
    length(approvedDraftHash) = 64
    AND approvedDraftHash ~ '^[0-9a-f]{64}$'
  )
)

CHECK (
  (status = 'approved' AND approvedDraftHash IS NOT NULL)
  OR (status <> 'approved')
)
```

The `CHECK` constraints enforce hexadecimal shape and require a hash when status is `approved`; they do not compare the approval hash to `DraftVersion.draftHash`. Before approval and again before sending, the backend compares `approvedDraftHash` with the canonical hash of the exact draft version. A database trigger may additionally enforce equality, but it is not required for the MVP design.

### 8.16 HumanTakeover

Tenant, conversation, owner actor, status, started/ended time, reason.

Partial unique active takeover per tenant/conversation.

### 8.17 SystemControl

Tenant, state, `sendingPaused`, pause reason, updating actor, timestamps. Tenant ID is unique.

### 8.18 IntentRule

Tenant, intent, label, description, mode, lock flag, reason, version, updater, timestamps.

Unique `(tenantId, intent)`. `angry_legal` and `unknown` require `human_escalation_required` and `locked=true`; every write and send boundary revalidates those values.

### 8.19 KnowledgeBaseEntry

Tenant, title, category, content, approved flag, approver, approval time, updater, soft-delete time, timestamps.

Only approved facts are used for drafting. Crawled POSCIG content remains untrusted until reviewed and approved.

### 8.20 AiExecution

Tenant, conversation, lead, email message, correlation ID, model, status, input/output references, hash, start/end time, safe error code.

Unique `(tenantId, correlationId)`. Raw prompts and model output should not be persisted unless approved and separately protected.

### 8.21 PipelineEvent

Tenant, execution, conversation, lead, step, label, status, safe message, JSON metadata, UTC occurrence time.

The trace is safe to publish through SSE. It must not contain credentials, raw untrusted content, or provider secrets.

### 8.22 FollowUp

Tenant, conversation, lead, email account, optional outbound message, status, scheduled time, immutable draft version, cancellation data, queue timestamps, idempotency key.

States: `scheduled`, `queued`, `sending`, `sent`, `cancelled`, `failed`, `suppressed`, `retry_pending`.

Replies cancel pending follow-ups through a PostgreSQL transaction. BullMQ jobs are deduplicated with the same tenant-scoped idempotency key.

### 8.23 AuditLog

| Field | Type | Constraints |
| --- | --- | --- |
| `id` | UUID | PK |
| `tenantId` | UUID | Tenant-qualified FK |
| `actorType` | enum `user`, `system`, `provider`, `api`, `worker` | Not null |
| `actorMembershipId` | UUID | Nullable tenant-qualified Membership FK |
| `actorExternalId` | VARCHAR(255) | Nullable, for non-user actors |
| `leadId` | UUID | Tenant-qualified FK, nullable |
| `conversationId` | UUID | Tenant-qualified FK, nullable |
| `outboundMessageId` | UUID | Tenant-qualified FK, nullable |
| `draftVersionId` | UUID | Tenant-qualified FK, nullable |
| `event` | VARCHAR(150) | Not null |
| `classification` | VARCHAR(100) | Nullable |
| `confidence` | DECIMAL(5,4) | Nullable |
| `ruleApplied` | VARCHAR(150) | Nullable |
| `outcome` | enum `Sent`, `Held for Approval`, `Blocked`, `Taken Over`, `Dismissed`, `Updated`, `Failed`, `Cancelled` | Not null |
| `source` | enum `mock`, `backend`, `user`, `provider`, `worker` | Not null |
| `details` | TEXT | Nullable |
| `beforeMetadata` | JSONB | Nullable, allowlisted and sanitized |
| `afterMetadata` | JSONB | Nullable, allowlisted and sanitized |
| `ipAddress` | INET | Nullable |
| `userAgent` | TEXT | Nullable |
| `correlationId` | UUID | Nullable |
| `timestamp` | TIMESTAMPTZ | Not null |

Before/after metadata is safe, allowlisted metadata only. It must not include bodies, credentials, tokens, secret references, inbound HTML, or unrestricted provider payloads.

For user actors, `actorMembershipId` identifies the user's role and tenant membership. `User` is global and is not directly referenced from `AuditLog`; the relationship is `AuditLog.tenantId + actorMembershipId -> Membership(tenantId,id)`, which then joins `Membership.userId -> User.id`. This prevents an actor from one tenant being attributed to another tenant.

Examples of approved metadata: status, reason code, rule ID, draft hash, email account ID, and recipient email hash. Recipient PII should be minimized.

Audit rows are append-only. Runtime database privileges should allow insert/select but not update/delete.

## 9. Relationships and cardinalities

| Relationship | Cardinality | Tenant constraint |
| --- | --- | --- |
| Tenant - Membership | 1:N | Both tenant-qualified |
| User - Membership | 1:N | User may span tenants |
| Role - Membership | 1:N | Tenant-owned role only in MVP; system roles are global templates and not assignable |
| Tenant - EmailAccount | 1:N | Composite tenant/key |
| Tenant - Lead | 1:N | Composite tenant/key |
| Tenant - LeadImport | 1:N | Composite tenant/key |
| LeadImport - LeadImportRow | 1:N | Composite tenant/key |
| Tenant - Conversation | 1:N | Composite tenant/key |
| Lead - Conversation | 1:N | Composite lead tenant match |
| Conversation - EmailMessage | 1:N | Composite tenant/conversation |
| Conversation - DraftVersion | 1:N | Composite tenant/conversation |
| DraftVersion - OutboundMessage | 1:1 | MVP permits one outbound message per draft version |
| OutboundMessage - ApprovalRequest | 1:1 | Unique outbound ID, unique draft ID, and composite tenant/outbound/draft |
| Conversation - Alert | 1:N; at most one pending | Partial unique index |
| Conversation - HumanTakeover | 1:N over history | At most one active |
| Tenant - SuppressionEntry | 1:N | Composite tenant/key |
| Lead - SuppressionEntry | 1:N optional | Composite tenant/lead |
| OutboundMessage - SuppressionCheck | 1:N | Send-time evidence |
| Tenant - SystemControl | 1:1 | Tenant ID unique |
| Tenant - IntentRule | 1:N | One row per intent |
| Tenant - KnowledgeBaseEntry | 1:N | Composite tenant/key |
| Lead - FollowUp | 1:N | Composite tenant/lead |
| Conversation - FollowUp | 1:N | Composite tenant/conversation |
| Tenant - AiExecution | 1:N | Composite tenant/key |
| AiExecution - PipelineEvent | 1:N | Composite tenant/execution |
| Conversation - PipelineEvent | 1:N | Composite tenant/conversation |
| Tenant - AuditLog | 1:N | Composite tenant/key |
| Membership - AuditLog | 1:N for user actors | Tenant-qualified membership/actor relationship |
| Tenant - ProviderWebhookReceipt | 1:N | Tenant + provider event unique |

## 10. Send policy chain

For every outbound send or follow-up:

1. Verify all entities belong to the current tenant.
2. Verify the outbound message references the exact `DraftVersion`.
3. Verify no new draft version invalidated the pending approval.
4. Verify active human takeover is absent.
5. Verify global pause is false.
6. Verify the lead is active and not suppressed.
7. Check active suppression for the exact normalized recipient.
8. Verify `angry_legal` and `unknown` cannot use AI auto-send.
9. Verify an immutable approval still matches the exact draft hash.
10. Atomically transition `approved -> sending`.
11. Submit once with the tenant-scoped idempotency key.
12. Reconcile ambiguous provider acknowledgement into `provider_submitted`, `retry_pending`, or `failed`.
13. Create audit and suppression-check records.

The application must never treat `sending`, `submission_unknown`, or `retry_pending` as delivered.

### 10.1 Database and service enforcement boundaries

PostgreSQL enforces structural and invariant constraints:

- allowed state values and row-local required/forbidden fields
- immutable draft rows
- unique one-to-one `draftVersionId -> OutboundMessage`
- approval status/hash shape and one-to-one approval relationships
- tenant-scoped unique idempotency and provider identifiers
- composite tenant foreign keys
- partial uniqueness for active takeover, pending alerts, active suppression, and active leads

Backend services and workers enforce contextual policy and old-to-new send-state transitions:

- approved-send guard chain
- global pause
- human takeover
- suppression lookup
- `angry_legal` and `unknown` escalation
- exact draft hash matching
- provider acknowledgement and reconciliation
- BullMQ retry scheduling
- cancellation of follow-ups after inbound replies
- atomic state transitions and lease ownership

A transition is implemented by the backend using a PostgreSQL transaction and a conditional update that matches the expected old state. The update's affected-row count must be exactly one before provider submission continues. PostgreSQL remains the authority for structural constraints and row-local invariants, while the backend is responsible for validating and enforcing the allowed old-to-new transition.

## 11. Partial indexes requiring custom SQL migrations

Prisma migrations require custom SQL for:

- Active lead unique normalized email.
- Active suppression uniqueness.
- Active human takeover uniqueness.
- Pending alert uniqueness.
- Role system-role uniqueness.
- Tenant role uniqueness where `tenantId IS NOT NULL`.
- Membership system-role assignment prevention, preferably through a database trigger or equivalent constraint.
- ApprovalRequest outbound/draft one-to-one uniqueness and composite consistency.
- Nullable provider message ID uniqueness.
- Nullable provider submission ID uniqueness.
- Active follow-up or scheduled-state indexes if partial indexes are preferred.

Provider identifier partial indexes should use:

```sql
CREATE UNIQUE INDEX provider_message_account_unique
ON "OutboundMessage"(tenantId, emailAccountId, providerMessageId)
WHERE providerMessageId IS NOT NULL;

CREATE UNIQUE INDEX provider_submission_account_unique
ON "OutboundMessage"(tenantId, emailAccountId, providerSubmissionId)
WHERE providerSubmissionId IS NOT NULL;
```

Migrations must also add:

- Composite unique parent keys for tenant-qualified foreign keys.
- Composite foreign keys for tenant-owned relationships.
- Check constraints for role and state invariants.
- ENUM/type constraints or database checks.

No partial index should be defined until the corresponding migration is reviewed.

## 12. Data flow and source of truth

### 12.1 PostgreSQL durable state

PostgreSQL stores:

- tenant data and authorization
- imported leads
- provider receipt identity
- conversation and message state
- immutable draft versions
- approval decisions
- send and reconciliation state
- follow-up state
- suppression state
- system pause
- audit and pipeline events

### 12.2 Redis and BullMQ

Redis/BullMQ temporarily store:

- job availability
- retry delays
- worker leases
- queue progress
- provider event work
- follow-up scheduling triggers

Redis is never authoritative. Worker completion, retry, or crash cannot advance outbound or follow-up state without PostgreSQL reconciliation.

## 13. Retention and audit strategy

- [ASSUMED] Pipeline events: 90-day retention.
- [ASSUMED] Audit records: 24-month retention with legal-hold support.
- Transactional leads, conversations, approvals, and sends remain until approved deletion or tenant deletion.
- Soft-deleted records remain recoverable under tenant policy.
- Provider payload references must expire according to provider and privacy policy.
- HTML and large message bodies can use external object storage.
- Audit metadata is allowlisted and cannot contain credentials or raw untrusted content.
- Tenant deletion is a documented export/anonymize workflow, not an unrestricted cascade.

## 14. Frontend API contract mapping

| Frontend contract | Database entities |
| --- | --- |
| `Lead` | `Lead`, `HumanTakeover` derived state |
| `LeadImportRow` / `LeadImportSummary` | `LeadImport`, `LeadImportRow`, `Lead` |
| `Conversation` | `Conversation`, `EmailMessage`, `Lead`, `EmailAccount` |
| `EmailMessage` | `EmailMessage` |
| `PriorityAlert` | `Alert`, `Conversation`, `Lead` |
| Alert approve/edit/dismiss/takeover | `ApprovalRequest`, `DraftVersion`, `OutboundMessage`, `HumanTakeover`, `AuditLog` |
| `AgentRules` | `IntentRule`, `KnowledgeBaseEntry` |
| `KnowledgeBaseEntry` | `KnowledgeBaseEntry` |
| `IntentRule` | `IntentRule` |
| `AuditLogEntry` | `AuditLog` |
| `PipelineTraceEvent` | `PipelineEvent` |
| `AgentStatus` / `SystemStatus` | `SystemControl` plus aggregate views |
| `GlobalPauseState` | `SystemControl` |
| `SimulateInboundPayload` | `ProviderWebhookReceipt`, `EmailMessage`, `Conversation`, `AiExecution` |

Frontend response shapes and endpoint paths remain unchanged.

## 15. MVP workflow support

### Lead import

`LeadImport` and `LeadImportRow` retain batch totals and row reasons. Malformed input uses nullable `rawEmail`. Existing unsubscribed or bounced leads are not reactivated.

### Inbound reply

`ProviderWebhookReceipt` provides provider deduplication. `EmailMessage` stores untrusted content. `Conversation`/`Lead` are matched or created. AI execution and pipeline events record processing. Replies cancel pending follow-ups.

### AI drafting

Only approved knowledge entries are available. Retrieved content is passive. Missing evidence escalates instead of inventing facts. Draft output creates a `DraftVersion`.

### Human review

`Alert` exposes the queue. `ApprovalRequest` binds to one immutable draft hash. Editing creates a new draft and invalidates the old approval.

### Sending

Approval, draft hash, pause, takeover, suppression, intent, and tenant state are checked before provider submission. Ambiguous provider results use reconciliation rather than false delivery assumptions.

### Follow-ups

PostgreSQL stores durable scheduling and cancellation. BullMQ executes timing. Replies cancel pending follow-ups.

### Audit

Every send, hold, block, dismissal, takeover, approval, pause, rule, import, and follow-up cancellation writes tenant-scoped audit metadata.

## 16. Mermaid ER diagram

```mermaid
erDiagram
    Tenant ||--o{ Membership : has
    User ||--o{ Membership : belongs
    Role ||--o{ Membership : grants_tenant_role_only

    Tenant ||--o{ EmailAccount : owns
    Tenant ||--o{ Lead : owns
    Tenant ||--o{ LeadImport : creates
    LeadImport ||--o{ LeadImportRow : contains
    LeadImportRow o|--o| Lead : matches

    Tenant ||--o{ Conversation : owns
    Lead ||--o{ Conversation : has
    EmailAccount ||--o{ Conversation : uses
    Conversation ||--o{ EmailMessage : contains
    Conversation ||--o{ DraftVersion : drafts

    DraftVersion ||--o| OutboundMessage : proposes
    EmailMessage o|--o| OutboundMessage : represents
    OutboundMessage ||--o| ApprovalRequest : receives

    Conversation ||--o{ Alert : creates
    Conversation ||--o{ HumanTakeover : has
    Conversation ||--o{ FollowUp : schedules
    Lead ||--o{ FollowUp : receives

    Tenant ||--o{ SuppressionEntry : owns
    Lead o|--o{ SuppressionEntry : matches
    OutboundMessage ||--o{ SuppressionCheck : checks

    Tenant ||--o| SystemControl : controls
    Tenant ||--o{ IntentRule : configures
    Tenant ||--o{ KnowledgeBaseEntry : owns

    Tenant ||--o{ AiExecution : owns
    AiExecution ||--o{ PipelineEvent : produces
    Conversation o|--o{ PipelineEvent : emits

    Tenant ||--o{ ProviderWebhookReceipt : receives
    Tenant ||--o{ AuditLog : owns
    Membership o|--o{ AuditLog : attributes_user_actor
```

## 17. Migration implementation sequence

This sequence is for design review only. No migration is created now.

1. Review and resolve unresolved decisions.
2. Create foundational migrations for Tenant, User, Role, Membership, and tenant composite keys.
   - Enforce tenant-role-only Membership assignments.
3. Add Lead, LeadImport, LeadImportRow, and lead uniqueness.
4. Add EmailAccount and ProviderWebhookReceipt.
5. Add Conversation, EmailMessage, and provider identifier indexes.
6. Add DraftVersion and OutboundMessage with sending states.
7. Add Alert, ApprovalRequest, HumanTakeover, and SystemControl.
8. Add SuppressionEntry, SuppressionCheck, and send-time checks.
9. Add IntentRule, KnowledgeBaseEntry, AiExecution, and PipelineEvent.
10. Add FollowUp and AuditLog.
11. Add custom SQL partial indexes and composite foreign keys.
12. Add database constraints/checks and tenant consistency assertions.
13. Generate the Prisma client and validate only after the approved migration plan is finalized.
14. Apply migrations only after explicit approval.

## 18. Important corrections from the initial design

- Tenant isolation now uses composite parent uniqueness and composite foreign keys.
- Tenant uniqueness is included in lead, email account, webhook, send, rule, and provider identifiers.
- System roles are not assignable to Membership in the MVP; only tenant-owned roles are permitted.
- Membership uniquely maps `(tenantId, userId)` to one role per tenant.
- DraftVersion has exactly one OutboundMessage in the MVP.
- DraftVersion UPDATE and DELETE are blocked by trigger and database privileges.
- Send-state old-to-new transitions use transactional conditional updates; row-level CHECK constraints cover only row-local invariants.
- ApprovalRequest is one-to-one with OutboundMessage and DraftVersion through unique and composite constraints.
- Draft and approval actor fields reference tenant Membership instead of global User.
- Provider message and submission identifiers are unique within tenant and email account.
- PostgreSQL CHECK constraints cover hash shape and approved-state requirements; application logic verifies exact draft hash equality.
- Database invariants and backend contextual send guards are explicitly separated.
- System and tenant roles use different partial unique constraints.
- Sending has explicit `sending`, `submission_unknown`, and `retry_pending` states.
- Provider idempotency and reconciliation are defined.
- Draft edits create new immutable `DraftVersion` rows.
- Approval is bound to one draft hash and is invalidated after editing.
- Webhook receipts include retry attempts, retry timestamps, errors, processing leases, and dead-letter states.
- `LeadImportRow.rawEmail` is nullable.
- Audit records include actor type, actor identity, and sanitized before/after metadata.
- PostgreSQL is identified as durable source of truth; Redis/BullMQ is execution infrastructure.
- Authentication, OAuth secrets, and provider integration details are separated from database-domain design.

## 19. Remaining unresolved decisions

1. Authentication mechanism and external identity provider.
2. Permission matrix and role inheritance semantics.
3. Whether approval immediately submits or only authorizes a later send.
4. Provider choice and provider acknowledgement semantics.
5. Secret-manager implementation and key rotation.
6. Canonical lead-import JSON versus multipart CSV contract.
7. Import batch limits and partial-success transactions.
8. Provider webhook authentication and separate simulator route.
9. SSE replay, heartbeat, fan-out, and event retention.
10. REST pagination and canonical response envelope.
11. Follow-up sequence cadence and retry limits.
12. Bounce and complaint suppression authority.
13. Soft-delete and tenant/anonymization workflow.
14. Exact retention periods and legal-hold workflow.
15. Whether raw prompt/output or inbound HTML is stored.
