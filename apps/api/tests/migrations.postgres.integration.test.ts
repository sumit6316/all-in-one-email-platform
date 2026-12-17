import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaClient } from "../src/generated/prisma/client.ts";

const apiDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const testUrl = process.env.MIGRATION_TEST_DATABASE_URL;
const acknowledged = process.env.MIGRATION_TEST_DATABASE_ACKNOWLEDGED === "isolated";

test("migrations initialize an empty isolated PostgreSQL database and deploy idempotently", {
  skip: !testUrl || !acknowledged
    ? "Set MIGRATION_TEST_DATABASE_URL and MIGRATION_TEST_DATABASE_ACKNOWLEDGED=isolated for a disposable local database."
    : false,
}, async () => {
  assert.ok(testUrl);
  const target = new URL(testUrl);
  const dbName = decodeURIComponent(target.pathname.replace(/^\/+/, ""));
  assert.ok(["postgres:", "postgresql:"].includes(target.protocol));
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(target.hostname));
  assert.ok(dbName.toLowerCase().endsWith("_test"));
  assert.ok(!target.searchParams.has("schema") || target.searchParams.get("schema") === "public");
  for (const configured of [process.env.DATABASE_URL, process.env.DIRECT_URL]) {
    if (!configured) continue;
    const application = new URL(configured);
    const applicationName = decodeURIComponent(application.pathname.replace(/^\/+/, ""));
    const localHosts = ["localhost", "127.0.0.1", "[::1]"];
    const sameHost = application.hostname === target.hostname ||
      (localHosts.includes(application.hostname) && localHosts.includes(target.hostname));
    assert.ok(!(sameHost && applicationName === dbName), "Test target must differ from the application database.");
  }

  const prisma = new PrismaClient({ adapter: new PrismaNeon({ connectionString: testUrl }) });
  const deploy = () => {
    const result = spawnSync(process.execPath, [
      resolve(apiDir, "node_modules", "prisma", "build", "index.js"),
      "migrate", "deploy",
    ], {
      cwd: apiDir,
      env: { ...process.env, DIRECT_URL: testUrl },
      encoding: "utf8",
    });
    assert.equal(result.status, 0, `Migration deployment failed (exit ${result.status}, signal ${result.signal ?? "none"}); inspect diagnostics privately.`);
  };

  try {
    const identity = await prisma.$queryRaw<Array<{ database: string; schema: string }>>`
      SELECT current_database()::text AS database, current_schema()::text AS schema
    `;
    assert.equal(identity[0]?.database, dbName);
    assert.equal(identity[0]?.schema, "public");
    const existing = await prisma.$queryRaw<Array<{ name: string }>>`
      SELECT tablename::text AS name FROM pg_tables WHERE schemaname = 'public'
    `;
    assert.deepEqual(existing, [], "Migration test requires an empty public schema.");
    deploy();

    const schema = readFileSync(resolve(apiDir, "prisma", "schema.prisma"), "utf8");
    const baseline = readFileSync(resolve(apiDir, "prisma", "migrations", "20261217000000_initial", "migration.sql"), "utf8");
    const models = [...schema.matchAll(/^model\s+(\w+)\s*\{/gm)].map((match) => match[1]);
    const enums = [...schema.matchAll(/^enum\s+(\w+)\s*\{([^}]+)\}/gm)];
    const tables = await prisma.$queryRaw<Array<{ name: string }>>`
      SELECT tablename::text AS name FROM pg_tables WHERE schemaname = 'public'
    `;
    const types = await prisma.$queryRaw<Array<{ name: string; value: string }>>`
      SELECT t.typname::text AS name, e.enumlabel::text AS value FROM pg_type t
      JOIN pg_namespace n ON n.oid = t.typnamespace
      JOIN pg_enum e ON e.enumtypid = t.oid
      WHERE n.nspname = 'public' AND t.typtype = 'e'
      ORDER BY e.enumsortorder
    `;
    for (const model of models) assert.ok(tables.some((table) => table.name === model), `Missing table ${model}`);
    for (const [, name, body] of enums) {
      const expected = body!.split("\n").map((line) => line.trim()).filter(Boolean);
      assert.deepEqual(types.filter((type) => type.name === name).map((type) => type.value), expected, `Invalid enum ${name}`);
    }

    const foreignKeys = await prisma.$queryRaw<Array<{ name: string; valid: boolean }>>`
      SELECT c.conname::text AS name, c.convalidated AS valid FROM pg_constraint c
      JOIN pg_namespace n ON n.oid = c.connamespace
      WHERE c.contype = 'f' AND n.nspname = 'public'
    `;
    for (const [, name] of baseline.matchAll(/ADD CONSTRAINT "([^"]+)" FOREIGN KEY/g)) {
      assert.ok(foreignKeys.some((key) => key.name === name && key.valid), `Missing or invalid foreign key ${name}`);
    }
    const customObjects = await prisma.$queryRaw<Array<{ name: string }>>`
      SELECT indexname::text AS name FROM pg_indexes WHERE schemaname = 'public'
      UNION ALL
      SELECT tgname::text AS name FROM pg_trigger WHERE NOT tgisinternal
    `;
    for (const name of [
      "Lead_active_tenant_emailNormalized_uidx",
      "HumanTakeover_one_active_per_conversation_uidx",
      "KnowledgeBaseChunk_embedding_hnsw_idx",
      "KnowledgeBaseChunk_content_fts_idx",
      "draft_version_immutable",
    ]) assert.ok(customObjects.some((object) => object.name === name), `Missing ${name}`);
    for (const [, name] of baseline.matchAll(/CREATE (?:UNIQUE )?INDEX "([^"]+)"/g)) {
      assert.ok(customObjects.some((object) => object.name === name), `Missing index ${name}`);
    }

    const id = randomUUID();
    await prisma.tenant.create({ data: { id, name: "Migration test", slug: `migration-${id}`, status: "active" } });
    assert.equal(await prisma.pipelineEvent.count({ where: { tenantId: id } }), 0);
    const historyBefore = await prisma.$queryRaw<Array<{ migration_name: string; finished_at: Date | null }>>`
      SELECT migration_name, finished_at FROM "_prisma_migrations" ORDER BY migration_name
    `;
    assert.equal(historyBefore.length, 2);
    assert.ok(historyBefore.every((migration) => migration.finished_at !== null));
    deploy();
    const historyAfter = await prisma.$queryRaw<Array<{ migration_name: string; finished_at: Date | null }>>`
      SELECT migration_name, finished_at FROM "_prisma_migrations" ORDER BY migration_name
    `;
    assert.deepEqual(historyAfter, historyBefore);
    assert.ok(await prisma.tenant.findUnique({ where: { id } }));
  } finally {
    await prisma.$disconnect();
  }
});
