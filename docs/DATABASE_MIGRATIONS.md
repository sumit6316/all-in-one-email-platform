# Database migrations

Status: on 2026-12-17, the user-authorized reset of the configured Neon
`neondb` applied both migrations. Live catalog and Prisma query checks passed.
This does not establish the state of any other database or replace isolated
migration testing and target-specific review.

The [reconciliation assessment](NEON_RECONCILIATION.md) records the historical
pre-reset findings. Do not apply or baseline the initial migration on any other
populated database based solely on a table count.

## Architecture and migration contents

From `apps/api`, Prisma 7 reads `prisma/schema.prisma` and `prisma.config.ts`.
The CLI uses `DIRECT_URL`; the application uses `DATABASE_URL` with the Neon
adapter. Both must identify the intended database (typically direct and pooled
endpoints respectively). The config loads the API's `.env`, but process
environment values take precedence. Never publish connection strings.

`prisma/migrations/20261217000000_initial` is generated from the current schema:
33 models, 40 enums, tenant-qualified keys, indexes and foreign keys, including
`PipelineEvent`, follow-ups, and the rules outbox/execution tables. It creates
the `vector` extension before the vector column. Installation requires an
available pgvector extension and appropriate database privileges.

`20261217000001_database_invariants` adds active lead, suppression and takeover
uniqueness; system-role and provider identifier uniqueness; role, escalation,
knowledge and approval checks; the immutable draft trigger; and vector HNSW and
full-text indexes. HNSW requires a pgvector version supporting HNSW. The draft
trigger also blocks cascaded draft deletion, including tenant deletion. Configure
a separate, least-privileged runtime role without draft UPDATE/DELETE privileges;
also deny UPDATE/DELETE on the append-only `AuditLog`. Role provisioning and
approved retention are deployment responsibilities.
`Membership` already has a tenant-qualified role foreign key: with the role
scope check, it cannot reference a global role.

The documented one-pending-alert-per-conversation index is **not included**:
the current alert writer deliberately distinguishes events by intent and
received time and can create multiple pending alerts for a conversation.
Resolve that design conflict before enforcing it. Prisma does not represent all
custom objects, so schema diff alone is not a complete integrity audit. In
particular, a live-to-schema diff reports removal of the intentionally
SQL-managed `KnowledgeBaseChunk_embedding_hnsw_idx`; do not apply that diff
without reviewing its custom-index changes.

## Safety checklist

- Confirm the exact project, branch, database, schema, direct endpoint and
  migration role without printing credentials. Get explicit approval for
  connectivity and writes; pause workers and other writers as appropriate.
- Take and verify a restorable backup or Neon branch/restore point; rehearse
  against a representative isolated copy. Never reset, truncate, or use
  `db push` against an existing database as a reconciliation shortcut.
- Review every SQL statement, locks, permissions, extension version, disk and
  index-build time, and deployment window. Preflight existing duplicate keys,
  invalid foreign keys, check violations, and legacy rows requiring backfills.
- Inspect `_prisma_migrations`, all application tables, columns, enum values,
  indexes, foreign keys, constraints, triggers, extensions, and data. Preserve
  evidence of the original state. Do not infer compatibility from table names.
- In particular, inspect legacy knowledge entries and revisions: the initial
  migration does not backfill old data. A separately reviewed, data-preserving
  backfill is required if existing entries lack corresponding revisions.
- Do not mark any migration applied unless its entire intended schema and
  data prerequisites have been independently verified. Do not blindly apply
  the initial CREATE statements to a partially populated database.

## Fresh database

Create a new, empty PostgreSQL database through the infrastructure owner's
approved process. Confirm it is isolated, has pgvector available, and permits
extension creation (or have an administrator install it). From `apps/api`:

```powershell
npm run prisma:validate       # no database writes
npm run prisma:generate       # writes generated client files, not the database
npx prisma migrate status     # read-only database access
npx prisma migrate deploy     # DATABASE WRITE: only after target and SQL approval
npx prisma migrate status     # read-only verification
```

`migrate deploy` applies pending migrations in order and records their history;
it does not reset a database. Stop on any failure. A successful command alone
does not establish application behavior: run the database and application
checks below.

## Existing databases and adoption

Inspect the target read-only only after authorization. Distinguish:

1. **Empty schema, no migration history:** follow the fresh-database procedure.
2. **Existing Prisma history:** compare the exact recorded migration names,
   checksums and status with this repository. Different or failed histories
   require an individualized recovery plan; do not overwrite or resolve them
   blindly.
3. **Application tables without history, fully matching the initial schema:**
   compare the actual database to the initial schema, then independently check
   unsupported objects and application data. A Prisma diff can help:

   ```powershell
   npx prisma migrate diff --from-config-datasource --to-schema prisma\schema.prisma --script
   ```

   This is a read-only comparison, not proof that custom SQL or data are valid.
   The command compares with the current schema; future schema changes require
   comparing against the baseline's matching schema instead. After a DBA has
   confirmed exact initial equivalence, approved all backfills and checked that
   the second migration's constraints will succeed, they may record **only**
   the initial migration as applied using
   `npx prisma migrate resolve --applied 20261217000000_initial` (**DATABASE
   WRITE**). Then review whether the second migration's objects already exist;
   reconcile duplicates through a target-specific reviewed procedure before
   deployment. Never resolve a migration just to bypass an error.
4. **Partial or older schema:** do not apply the initial migration or baseline
   it. Compare the actual schema and data, inventory custom objects, and create
   and rehearse a target-specific, non-destructive reconciliation/backfill plan.
   Adopt history only after equivalence has been demonstrated. A general
   automatic upgrade cannot be safely generated without the actual starting
   state.

Do not use the historical SQL examples in the API README as an upgrade script.
They describe earlier proposals, not a verified migration for any existing
database. In particular, an existing knowledge-base backfill may need special
handling of approvals and memberships.

## Isolated migration testing

Provision a **new, empty, local** PostgreSQL database with a name ending
`_test`, pgvector available, and an extension-capable test role. It must not be
the application database. The test writes migrations and a tenant fixture and
leaves them in the database; it never resets or cleans an existing database.
Set the connection string privately in the shell or a secret manager, not in
source control or chat:

```powershell
$env:MIGRATION_TEST_DATABASE_URL = '<private local PostgreSQL URL>'
$env:MIGRATION_TEST_DATABASE_ACKNOWLEDGED = 'isolated'
node --experimental-strip-types --test tests\migrations.postgres.integration.test.ts
```

The test refuses a non-loopback, non-`_test`, configured application target,
or a nonempty public schema. It checks schema models/enum values, baseline
foreign keys and indexes, selected custom objects, migration history, a Prisma pipeline-event
query, and a repeated deployment preserving a tenant row. It does **not** prove
every relation's semantics, constraint, worker workflow, failed-migration recovery, or
upgrade from a populated older schema; test those separately on a representative
copy. Run `npm test` and the existing opt-in PostgreSQL integration tests too;
their separate target and acknowledgement requirements are in the API README.
Skipped tests are not successful database validation.

## Future changes and deployment

On a separately approved development database only, create a named migration
with `npm run prisma:migrate -- --name <name>` (**DATABASE WRITE** and may use a
shadow database). Review the generated SQL, preserve custom PostgreSQL objects,
test fresh and incremental upgrades with representative data, and commit the
schema and migration together. In CI/deployment, validate and generate the
client, approve the exact target and SQL, then run `npx prisma migrate deploy`
once as a deployment step before starting application instances. Run `npx
prisma migrate status` afterward. Never run `migrate dev` in production.

For `P2021`, confirm the selected database and schema and inspect migration
status and the missing table; do not create an isolated table as a workaround.
For extension or permission failures, arrange administrator provisioning
before retrying. Prisma migration failures can leave partial changes: stop
writers, investigate the actual state and logs, restore a verified backup or
prepare an audited corrective migration, then use Prisma's documented
`migrate resolve` procedure only after a DBA verifies the recovery. There is no
automatic rollback guarantee.
