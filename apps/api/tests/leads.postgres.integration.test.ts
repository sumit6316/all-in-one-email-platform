import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import { PrismaLeadRepository } from "../src/modules/leads/lead.repository.ts";
import type { LeadRepository, PersistImportRowInput } from "../src/modules/leads/lead.repository.ts";
import { LeadImportService } from "../src/modules/leads/lead-import.service.ts";
import type { LeadCreateData } from "../src/modules/leads/lead.types.ts";

function databaseName(url: URL): string {
  return decodeURIComponent(url.pathname.replace(/^\/+/, ""));
}

function integrationSkipReason(): string | undefined {
  const testUrl = process.env.LEADS_TEST_DATABASE_URL;
  if (!testUrl || process.env.LEADS_TEST_DATABASE_ACKNOWLEDGED !== "isolated") {
    return "Set LEADS_TEST_DATABASE_URL and LEADS_TEST_DATABASE_ACKNOWLEDGED=isolated to run PostgreSQL integration tests.";
  }
  if (!process.env.DATABASE_URL) {
    return "DATABASE_URL is required to verify the integration database is separate.";
  }

  try {
    const isolatedUrl = new URL(testUrl);
    const applicationUrl = new URL(process.env.DATABASE_URL);
    const isolatedDatabase = databaseName(isolatedUrl).toLowerCase();

    if (!["postgres:", "postgresql:"].includes(isolatedUrl.protocol)) {
      return "LEADS_TEST_DATABASE_URL must be a PostgreSQL URL.";
    }
    if (!isolatedDatabase.endsWith("_test")) {
      return "The integration database name must end with _test.";
    }
    if (isolatedUrl.hostname === applicationUrl.hostname) {
      return "The integration test database must use a separate host from the configured application database.";
    }
  } catch {
    return "LEADS_TEST_DATABASE_URL must be a valid isolated PostgreSQL URL.";
  }

  return undefined;
}

const skipReason = integrationSkipReason();

function makeLead(email: string, name = "Integration Lead"): LeadCreateData {
  return {
    name,
    email,
    company: "Integration Test",
    status: "new",
  };
}

function failOnImportRow(
  repository: LeadRepository,
  failedRowNumber: number,
  onBatchCreated: (id: string) => void,
): LeadRepository {
  return new Proxy(repository, {
    get(target, property) {
      if (property === "createImport") {
        return async (...args: Parameters<LeadRepository["createImport"]>) => {
          const batch = await target.createImport(...args);
          onBatchCreated(batch.id);
          return batch;
        };
      }
      if (property === "persistImportRow") {
        return async (input: PersistImportRowInput) => {
          if (input.rowNumber === failedRowNumber) {
            throw new Error("Injected import-row persistence failure.");
          }
          return target.persistImportRow(input);
        };
      }

      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

test(
  "lead repository PostgreSQL integration scenarios",
  { skip: skipReason ?? false },
  async (t) => {
    const connectionString = process.env.LEADS_TEST_DATABASE_URL;
    assert.ok(connectionString);

    const client = new PrismaClient({
      adapter: new PrismaNeon({ connectionString }),
    });
    const repository = new PrismaLeadRepository(client);
    const importer = new LeadImportService(repository);
    const tenantIds = [randomUUID(), randomUUID()];
    const userId = randomUUID();
    const createdTenantIds: string[] = [];
    let createdUser = false;

    try {
      await client.$connect();
      const activeEmailIndexes = await client.$queryRaw<
        Array<{ indexname: string; indexdef: string }>
      >`
        SELECT indexname::text AS indexname, indexdef
        FROM pg_indexes
        WHERE schemaname = current_schema()
          AND tablename = 'Lead'
          AND indexname = 'Lead_active_tenant_emailNormalized_uidx'
      `;
      assert.equal(
        activeEmailIndexes.length,
        1,
        "The isolated test database must have the approved active-email index.",
      );
      assert.match(activeEmailIndexes[0]!.indexdef, /UNIQUE INDEX/i);
      assert.match(
        activeEmailIndexes[0]!.indexdef,
        /"tenantId".*"emailNormalized".*WHERE .*"deletedAt" IS NULL/i,
      );

      await client.user.create({
        data: {
          id: userId,
          emailNormalized: `${userId}@integration.invalid`,
          name: "Lead Integration Test",
          status: "active",
        },
      });
      createdUser = true;

      for (const [index, tenantId] of tenantIds.entries()) {
        await client.tenant.create({
          data: {
            id: tenantId,
            name: `Lead Integration Test ${index}`,
            slug: `lead-integration-${tenantId}`,
            status: "active",
          },
        });
        createdTenantIds.push(tenantId);
      }

      await t.test("concurrent creates preserve one active tenant/email row", async () => {
        const email = `${randomUUID()}@integration.invalid`;
        const results = await Promise.all([
          repository.create(tenantIds[0]!, makeLead(email, "Concurrent A")),
          repository.create(tenantIds[0]!, makeLead(email, "Concurrent B")),
        ]);
        const saved = results.filter((result) => result.kind === "saved");
        const rejected = results.filter((result) => result.kind !== "saved");

        assert.equal(saved.length, 1);
        assert.equal(rejected.length, 1);
        assert.ok(
          rejected[0]?.kind === "duplicate" || rejected[0]?.kind === "conflict",
        );
        assert.equal(
          await client.lead.count({
            where: {
              tenantId: tenantIds[0],
              emailNormalized: email,
              deletedAt: null,
            },
          }),
          1,
        );
      });

      await t.test("same-import duplicates are recorded as skipped", async () => {
        const email = `${randomUUID()}@integration.invalid`;
        const result = await importer.importRows(
          tenantIds[0]!,
          userId,
          "json",
          [makeLead(email), makeLead(email, "Duplicate Row")],
        );

        assert.equal(result.imported, 1);
        assert.equal(result.skipped, 1);
        assert.equal(result.invalid, 0);
        assert.deepEqual(
          result.results.map((row) => row.status),
          ["imported", "skipped"],
        );
      });

      await t.test("a failed row transaction rolls back its lead insert", async () => {
        const email = `${randomUUID()}@integration.invalid`;
        await assert.rejects(
          repository.importLeadRow({
            tenantId: tenantIds[0]!,
            importId: randomUUID(),
            rowNumber: 1,
            rawEmail: email,
            normalizedEmail: email,
            data: makeLead(email),
          }),
        );

        assert.equal(
          await client.lead.count({
            where: { tenantId: tenantIds[0], emailNormalized: email },
          }),
          0,
        );
      });

      await t.test("a later batch failure preserves earlier rows and marks batch failed", async () => {
        const email = `${randomUUID()}@integration.invalid`;
        let importId: string | undefined;
        const repositoryWithFailure = failOnImportRow(
          repository,
          2,
          (id) => {
            importId = id;
          },
        );
        const failingImporter = new LeadImportService(repositoryWithFailure);

        await assert.rejects(
          failingImporter.importRows(
            tenantIds[0]!,
            userId,
            "json",
            [
              makeLead(email, "Committed Row"),
              { name: "", email: "invalid", company: "Invalid Row" },
            ],
          ),
          /Injected import-row persistence failure/,
        );

        assert.ok(importId);
        const batch = await client.leadImport.findUniqueOrThrow({
          where: { id: importId },
        });
        const rows = await client.leadImportRow.findMany({
          where: { tenantId: tenantIds[0], leadImportId: importId },
        });
        assert.equal(batch.status, "failed");
        assert.equal(batch.importedRows, 1);
        assert.equal(rows.length, 1);
        assert.equal(
          await client.lead.count({
            where: {
              tenantId: tenantIds[0],
              emailNormalized: email,
              deletedAt: null,
            },
          }),
          1,
        );
      });

      await t.test("identical addresses are isolated by tenant", async () => {
        const email = `${randomUUID()}@integration.invalid`;
        const first = await repository.create(
          tenantIds[0]!,
          makeLead(email, "Tenant One"),
        );
        const second = await repository.create(
          tenantIds[1]!,
          makeLead(email, "Tenant Two"),
        );

        assert.equal(first.kind, "saved");
        assert.equal(second.kind, "saved");
        if (first.kind === "saved") {
          assert.equal(await repository.getById(tenantIds[1]!, first.lead.id), null);
        }
      });

      await t.test("soft-deleted addresses can be recreated", async () => {
        const email = `${randomUUID()}@integration.invalid`;
        const original = await repository.create(
          tenantIds[0]!,
          makeLead(email, "Original"),
        );
        assert.equal(original.kind, "saved");
        if (original.kind !== "saved") return;

        assert.equal(
          await repository.softDelete(tenantIds[0]!, original.lead.id, new Date()),
          true,
        );
        const replacement = await repository.create(
          tenantIds[0]!,
          makeLead(email, "Replacement"),
        );
        assert.equal(replacement.kind, "saved");
        assert.equal(await repository.getById(tenantIds[0]!, original.lead.id), null);
      });
    } finally {
      if (createdTenantIds.length > 0) {
        await client.leadImportRow.deleteMany({
          where: { tenantId: { in: createdTenantIds } },
        });
        await client.leadImport.deleteMany({
          where: { tenantId: { in: createdTenantIds } },
        });
        await client.lead.deleteMany({
          where: { tenantId: { in: createdTenantIds } },
        });
        await client.tenant.deleteMany({
          where: { id: { in: createdTenantIds } },
        });
      }
      if (createdUser) {
        await client.user.deleteMany({ where: { id: userId } });
      }
      await client.$disconnect();
    }
  },
);
