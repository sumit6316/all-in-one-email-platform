# Neon schema reconciliation assessment

**Historical assessment:** On 2026-12-17 the user authorized a reset of the
configured production `neondb`; both existing migrations were applied and live
catalog checks passed. The pre-reset reconciliation path below was not run and
does not describe that database's current state.

## Status and evidence

The following are **user-reported**, not independently verified in this task:
production branch `neondb` contains 24 application tables, no
`_prisma_migrations`, no installed pgvector, and no `PipelineEvent`, `FollowUp`,
`AutomationEventOutbox`, or `AuditLog` table. No connection to Neon or database
write was made. The names and definitions of the 24 tables are unknown; the
count does not establish that the database contains exactly nine of the 33
target tables.

The user also reports absent `FollowUpExecution`, `AgentRun`, and `AgentTrace`.
None is a model or repository table reference in this checkout. Do **not**
create them without separately establishing a real application requirement.

The target inventory is in `apps/api/prisma/schema.prisma`. Its 33 models are:
`Tenant`, `User`, `Role`, `Membership`, `RefreshSession`, `SystemControl`,
`Lead`, `LeadImport`, `LeadImportRow`, `EmailAccount`, `OAuthState`,
`ProviderWebhookReceipt`, `Conversation`, `EmailMessage`, `DraftVersion`,
`OutboundMessage`, `ApprovalRequest`, `Alert`, `HumanTakeover`,
`SuppressionEntry`, `SuppressionCheck`, `IntentRule`, `KnowledgeBaseEntry`,
`KnowledgeBaseRevision`, `KnowledgeBaseChunk`, `AiExecution`, `PipelineEvent`,
`FollowUpSequence`, `FollowUp`, `AuditLog`, `AutomationRule`,
`AutomationEventOutbox`, and `AutomationRuleExecution`.

The initial migration matches a fresh Prisma 7.10.1 empty-to-current-schema
diff plus the pgvector extension statement: 40 enums, 33 tables, 95 ordinary
indexes, 55 unique indexes and 97 foreign keys. Its SQL contains the complete
target columns, defaults, enum values, primary keys and relations. The second
migration adds six partial unique indexes, eight checks, a draft immutability
function/trigger, and two knowledge indexes. There are no explicit DROP,
TRUNCATE, DELETE, or data-clearing UPDATE statements in either migration.
This is a static review, not proof of safe execution.

**Missing from the actual database:** apart from the user-reported objects
above, exact missing or incompatible columns, enum values, foreign keys,
indexes, checks, triggers, and existing custom objects are **unknown**. A full
comparison cannot be derived from a table count or a missing-table list. No
target-specific repair migration has been generated: doing so without the
actual definitions could overwrite, conflict with, or falsely certify data.

## Application dependencies and risks

- The pipeline repository reads `PipelineEvent`, which has required
  tenant-qualified references to `Tenant` and `AiExecution`, plus optional
  conversation and lead references. A table alone is insufficient if parent
  keys or types differ.
- Follow-up workers read `FollowUp`, `FollowUpSequence`, `Tenant`,
  `Conversation`, `EmailAccount`, `OutboundMessage`, `EmailMessage`,
  `HumanTakeover`, and `SuppressionEntry`; claims use transactions and
  `FOR UPDATE SKIP LOCKED`.
- Rules workers read and mutate `AutomationEventOutbox`, `AutomationRule`,
  `AutomationRuleExecution`, `Tenant`, and `SystemControl`; they use row locks
  and also write `AuditLog`. Audit, inbound, AI and other transactions also
  write audit or outbox rows. Missing or incompatible dependencies can roll
  back otherwise unrelated operations. Actual worker errors have not been
  diagnosed against Neon.
- `KnowledgeBaseChunk.embedding` requires `vector(1536)`. Extension
  availability, version, installation privileges, schema and runtime search
  path must be checked. `CREATE EXTENSION IF NOT EXISTS` does not grant
  permission or guarantee an existing extension is in the expected schema.
  The HNSW index additionally requires a compatible pgvector version.
- Unique indexes and validated checks can fail on existing duplicates or
  invalid data. Adding indexes and foreign keys can lock or scan large tables.
  The draft trigger blocks cascaded draft deletion, including tenant deletion.
  Role privileges, audit retention, data backfills and unresolved
  pending-alert uniqueness require separate review.
- Prisma's migration CLI uses `DIRECT_URL`; the Prisma 7 Neon runtime adapter
  uses `DATABASE_URL`. Verify both identify the same intended database without
  sharing credentials. Compatibility with the live Neon schema and role is
  not established by schema validation.

## Obtain the missing evidence

After the owner authorizes a **read-only** inspection, run the following from
`apps/api` using a privately configured libpq connection to the exact target:

```powershell
psql -X -v ON_ERROR_STOP=1 -f scripts\inspect-schema.sql -o "$env:TEMP\neon-schema-inventory.txt"
```

The script uses a read-only transaction and queries catalogs rather than
application rows. It captures columns/types/defaults, enums, constraints,
indexes, triggers/function definitions, extensions, and limited privilege
information. Extension availability and privileges still need administrator
confirmation. Output can contain sensitive literals in defaults or functions;
review and redact secrets before sharing it. Do not send credentials or data.
Also obtain a reviewed schema-only dump/introspection including non-public
objects and privileges when relevant. Retain the original privately for the
DBA. Redaction must not erase type, default or constraint semantics.

Generate a Prisma-only comparison **offline** from a reviewed introspected
Prisma schema and the checked-in target; inspect the result as a proposal,
never execute it without review:

```powershell
npx prisma migrate diff --from-schema <reviewed-existing.prisma> --to-schema prisma\schema.prisma --script --output <private-diff.sql>
```

This cannot compare custom triggers, all checks, permissions or data. Compare
those separately against both migration SQL files and the catalog inventory.
Confirm the snapshot represents the exact branch and remains current while
the repair is reviewed. Identify and preflight each incompatible object and
data condition before generating repair SQL.

## Existing production: repair, then adopt

1. Verify the target and current history, stop or coordinate writers, and take
   a tested backup/restore point. Rehearse on an isolated representative copy.
2. With the full source inventory, prepare a **separate, version-controlled,
   target-specific repair SQL artifact**, outside the normal fresh migration
   chain. Create only proven-missing objects and additive, compatible changes
   in dependency order. Handle required-column backfills, duplicate resolution,
   constraints, locks and extension provisioning through individually reviewed
   steps. Never use `IF NOT EXISTS` as evidence that an existing object matches.
   If equivalence requires destructive changes or unresolved data decisions,
   stop for an explicit plan; do not make them automatically.
3. Before any production write obtain explicit approval of the exact target,
   extension action, SQL, backup and maintenance procedure. If authorized,
   apply the reviewed repair using a documented DBA-controlled mechanism.
   Such application is a **database write** and is not automatically recorded
   in Prisma history; retain the SQL checksum, deployment log and verification
   evidence in the change record.
4. Independently verify the full effects of the initial migration and custom
   migration, including custom SQL, privileges and required data backfills.
   Only if both are genuinely present and equivalent, a DBA may adopt the
   existing two migrations using `prisma migrate resolve --applied` for each.
   Each command **writes migration metadata**. Do not mark either applied
   prematurely, and never run the original initial CREATE migration on these
   existing tables. Resolve in order; record and investigate partial adoption.
5. After adoption, check migration status and application behavior. Future
   changes use the common version-controlled migration chain. Do not assert
   successful production migration until target-specific checks pass.

If extension installation is unavailable, stop and ask an authorized Neon
administrator to provision a supported version, or decide on a separately
reviewed design. Do not silently drop vector support.

## Fresh database and future commands

The existing two migrations remain the fresh-database chain. On an approved,
new, empty PostgreSQL database with suitable pgvector support and privileges,
review both migrations and test them on an isolated database first. After
separate write approval, `npx prisma migrate deploy` applies them in order;
`npx prisma migrate status` checks history. `migrate deploy` writes to the
database; status requires database access. Do not use either against production
until the above adoption steps are complete.

The existing opt-in migration integration test invokes `migrate deploy` and
creates a fixture. It was **not run** in this task because deploy was
prohibited and no isolated pgvector-enabled target was available. See
`DATABASE_MIGRATIONS.md` for the opt-in commands, which require separate
authorization. No existing database was reset, and no credentials were
included in this report.
