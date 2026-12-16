import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { before, test } from "node:test";
import type { Server } from "node:http";
import express from "express";
import type { Authenticator } from "../src/auth/auth.middleware.ts";
import type {
  ImportLeadInput,
  LeadRepository,
  PersistImportRowInput,
} from "../src/modules/leads/lead.repository.ts";
import type {
  LeadCreateData,
  LeadImportCounts,
  LeadImportSourceType,
  LeadListQuery,
  LeadRecord,
  LeadUpdateData,
} from "../src/modules/leads/lead.types.ts";
import type { MembershipRecord } from "../src/auth/auth.types.ts";

process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "silent";
process.env.DATABASE_URL ??= "postgresql://test:test@localhost/test";
process.env.DIRECT_URL ??= "postgresql://test:test@localhost/test";
process.env.JWT_ACCESS_SECRET ??= randomBytes(32).toString("base64url");

const leadPermissions = [
  "leads:read",
  "leads:create",
  "leads:update",
  "leads:delete",
  "leads:import",
];

let createAccessToken: typeof import("../src/auth/token-service.ts").createAccessToken;
let createLeadRouter: typeof import("../src/modules/leads/lead.routes.ts").createLeadRouter;
let errorHandler: typeof import("../src/middleware/error-handler.ts").errorHandler;
let notFoundHandler: typeof import("../src/middleware/error-handler.ts").notFoundHandler;
let requestLogger: typeof import("../src/middleware/request-logger.ts").requestLogger;

before(async () => {
  ({ createAccessToken } = await import("../src/auth/token-service.ts"));
  ({ createLeadRouter } = await import("../src/modules/leads/lead.routes.ts"));
  ({ errorHandler, notFoundHandler } = await import("../src/middleware/error-handler.ts"));
  ({ requestLogger } = await import("../src/middleware/request-logger.ts"));
});

interface StoredImport {
  tenantId: string;
  sourceType: LeadImportSourceType;
  totalRows: number;
  status: "processing" | "completed" | "failed";
  counts: LeadImportCounts;
}

class MemoryLeadRepository implements LeadRepository {
  readonly leads = new Map<string, LeadRecord>();
  readonly imports = new Map<string, StoredImport>();
  readonly importRows: PersistImportRowInput[] = [];

  async list(tenantId: string, query: LeadListQuery) {
    let rows = [...this.leads.values()].filter(
      (lead) => lead.tenantId === tenantId && lead.deletedAt === null,
    );
    if (query.status) rows = rows.filter((lead) => lead.status === query.status);
    if (query.source) rows = rows.filter((lead) => lead.source === query.source);
    if (query.search) {
      const search = query.search.toLowerCase();
      rows = rows.filter((lead) =>
        [
          lead.name,
          lead.emailNormalized,
          lead.company,
          lead.role ?? "",
        ].some((value) => value.toLowerCase().includes(search)),
      );
    }

    const sortField =
      query.sortBy === "email" ? "emailNormalized" : query.sortBy;
    rows.sort((left, right) => {
      const leftValue = left[sortField];
      const rightValue = right[sortField];
      const comparison =
        leftValue instanceof Date
          ? leftValue.getTime() - (rightValue as Date).getTime()
          : String(leftValue).localeCompare(String(rightValue));
      return query.sortOrder === "asc" ? comparison : -comparison;
    });

    const total = rows.length;
    const offset = (query.page - 1) * query.limit;
    return { leads: rows.slice(offset, offset + query.limit), total };
  }

  async getById(tenantId: string, leadId: string) {
    const lead = this.leads.get(leadId);
    return lead?.tenantId === tenantId && lead.deletedAt === null ? lead : null;
  }

  async create(tenantId: string, input: LeadCreateData) {
    const duplicate = this.findDuplicate(tenantId, input.email);
    if (duplicate) return { kind: "duplicate" as const, status: duplicate.status };
    const lead = this.newLead(tenantId, input);
    this.leads.set(lead.id, lead);
    return { kind: "saved" as const, lead };
  }

  async update(tenantId: string, leadId: string, input: LeadUpdateData) {
    const current = await this.getById(tenantId, leadId);
    if (!current) return { kind: "notFound" as const };
    if (input.email) {
      const duplicate = this.findDuplicate(tenantId, input.email, leadId);
      if (duplicate) return { kind: "duplicate" as const, status: duplicate.status };
    }

    const updated: LeadRecord = {
      ...current,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.email !== undefined ? { emailNormalized: input.email } : {}),
      ...(input.company !== undefined ? { company: input.company } : {}),
      ...(input.role !== undefined ? { role: input.role } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.source !== undefined ? { source: input.source } : {}),
      updatedAt: new Date(),
    };
    this.leads.set(leadId, updated);
    return { kind: "saved" as const, lead: updated };
  }

  async softDelete(tenantId: string, leadId: string, deletedAt: Date) {
    const lead = await this.getById(tenantId, leadId);
    if (!lead) return false;
    this.leads.set(leadId, { ...lead, deletedAt, updatedAt: deletedAt });
    return true;
  }

  async createImport(
    tenantId: string,
    _importedByUserId: string,
    sourceType: LeadImportSourceType,
    totalRows: number,
  ) {
    const batch = {
      id: randomUUID(),
      tenantId,
      totalRows,
    };
    this.imports.set(batch.id, {
      tenantId,
      sourceType,
      totalRows,
      status: "processing",
      counts: { imported: 0, skipped: 0, invalid: 0 },
    });
    return batch;
  }

  async persistImportRow(input: PersistImportRowInput) {
    this.importRows.push(input);
  }

  async importLeadRow(input: ImportLeadInput) {
    const duplicate = this.findDuplicate(input.tenantId, input.data.email);
    if (duplicate) {
      const reason =
        duplicate.status === "unsubscribed" || duplicate.status === "bounced"
          ? `Suppressed lead (${duplicate.status}) cannot be reactivated by import.`
          : "Lead already exists.";
      this.importRows.push({
        ...input,
        status: "skipped",
        reason,
        leadId: duplicate.id,
      });
      return { status: "skipped" as const, reason, leadId: duplicate.id };
    }

    const lead = this.newLead(input.tenantId, input.data);
    this.leads.set(lead.id, lead);
    this.importRows.push({
      ...input,
      status: "imported",
      reason: null,
      leadId: lead.id,
    });
    return { status: "imported" as const, lead };
  }

  async finishImport(
    tenantId: string,
    importId: string,
    status: "completed" | "failed",
    counts: LeadImportCounts,
    _completedAt: Date,
  ) {
    const batch = this.imports.get(importId);
    if (!batch || batch.tenantId !== tenantId) {
      throw new Error("Import not found.");
    }
    batch.status = status;
    batch.counts = counts;
  }

  seed(tenantId: string, input: LeadCreateData): LeadRecord {
    const lead = this.newLead(tenantId, input);
    this.leads.set(lead.id, lead);
    return lead;
  }

  private findDuplicate(
    tenantId: string,
    email: string,
    exceptId?: string,
  ): LeadRecord | undefined {
    return [...this.leads.values()].find(
      (lead) =>
        lead.id !== exceptId &&
        lead.tenantId === tenantId &&
        lead.deletedAt === null &&
        lead.emailNormalized === email,
    );
  }

  private newLead(tenantId: string, input: LeadCreateData): LeadRecord {
    const now = new Date();
    return {
      id: randomUUID(),
      tenantId,
      name: input.name,
      emailNormalized: input.email,
      company: input.company,
      role: input.role ?? null,
      status: input.status,
      source: input.source ?? null,
      lastActivityAt: now,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };
  }
}

function createMembership(
  userId: string,
  tenantId: string,
  permissions: string[],
): MembershipRecord {
  return {
    id: randomUUID(),
    status: "active",
    tenant: {
      id: tenantId,
      name: "Lead Test Tenant",
      slug: "lead-test",
      status: "active",
    },
    role: {
      id: randomUUID(),
      name: "operator",
      tenantId,
      systemRole: false,
      permissions,
    },
  };
}

async function createTestContext(permissions = leadPermissions) {
  const userId = randomUUID();
  const sessionId = randomUUID();
  const tenantId = randomUUID();
  const membership = createMembership(userId, tenantId, permissions);
  const memberships = new Map<string, MembershipRecord>([[tenantId, membership]]);
  const auth: Authenticator = {
    async authenticateSession(candidateUserId, candidateSessionId) {
      if (candidateUserId !== userId || candidateSessionId !== sessionId) {
        const { HttpError } = await import("../src/errors/http-error.ts");
        throw new HttpError(401, "Authentication required.");
      }
    },
    async activeMembership(candidateUserId, candidateTenantId) {
      const candidate = memberships.get(candidateTenantId);
      if (
        candidateUserId !== userId ||
        !candidate ||
        candidate.status !== "active" ||
        candidate.tenant.status !== "active"
      ) {
        const { HttpError } = await import("../src/errors/http-error.ts");
        throw new HttpError(403, "Tenant access denied.");
      }
      return candidate;
    },
  };
  const token = await createAccessToken(userId, sessionId, tenantId);
  return { auth, membership, memberships, tenantId, token, userId };
}

async function withLeadServer<T>(
  auth: Authenticator,
  repository: LeadRepository,
  run: (baseUrl: string) => Promise<T>,
): Promise<T> {
  const app = express();
  app.use(requestLogger);
  app.use(express.json({ limit: "1mb" }));
  app.use("/api/leads", createLeadRouter(auth, repository));
  app.use(notFoundHandler);
  app.use(errorHandler);

  const server: Server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Test server did not bind to a TCP address.");
  }

  try {
    return await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

function authHeaders(token: string): HeadersInit {
  return {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
  };
}

function leadInput(overrides: Partial<LeadCreateData> = {}): LeadCreateData {
  return {
    name: "Avery Chen",
    email: "avery@example.com",
    company: "Example Corp",
    status: "new",
    ...overrides,
  };
}

test("lead routes reject unauthenticated access and default-deny roles", async () => {
  const repository = new MemoryLeadRepository();
  const context = await createTestContext([]);
  await withLeadServer(context.auth, repository, async (baseUrl) => {
    const unauthorized = await fetch(`${baseUrl}/api/leads`);
    assert.equal(unauthorized.status, 401);

    const denied = await fetch(`${baseUrl}/api/leads`, {
      headers: authHeaders(context.token),
    });
    assert.equal(denied.status, 403);
    assert.deepEqual(await denied.json(), {
      error: "Forbidden",
      message: "Permission denied",
    });
  });
});

test("lead creation normalizes email, validates input, and detects tenant duplicates", async () => {
  const repository = new MemoryLeadRepository();
  const context = await createTestContext();
  await withLeadServer(context.auth, repository, async (baseUrl) => {
    const createdResponse = await fetch(`${baseUrl}/api/leads`, {
      method: "POST",
      headers: authHeaders(context.token),
      body: JSON.stringify({
        name: "  Avery Chen ",
        email: " Avery@Example.com ",
        company: " Example Corp ",
      }),
    });
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();
    assert.equal(created.email, "avery@example.com");
    assert.equal(created.name, "Avery Chen");
    assert.equal(created.status, "new");

    const duplicate = await fetch(`${baseUrl}/api/leads`, {
      method: "POST",
      headers: authHeaders(context.token),
      body: JSON.stringify(leadInput()),
    });
    assert.equal(duplicate.status, 409);

    const invalidEmail = await fetch(`${baseUrl}/api/leads`, {
      method: "POST",
      headers: authHeaders(context.token),
      body: JSON.stringify({ ...leadInput(), email: "invalid" }),
    });
    assert.equal(invalidEmail.status, 400);

    const untrustedTenant = await fetch(`${baseUrl}/api/leads`, {
      method: "POST",
      headers: authHeaders(context.token),
      body: JSON.stringify({ ...leadInput({ email: "another@example.com" }), tenantId: randomUUID() }),
    });
    assert.equal(untrustedTenant.status, 400);
  });
});

test("lead list supports pagination, search, filters, and tenant isolation", async () => {
  const repository = new MemoryLeadRepository();
  const context = await createTestContext();
  const otherTenantId = randomUUID();
  const otherMembership = createMembership(context.userId, otherTenantId, leadPermissions);
  context.memberships.set(otherTenantId, otherMembership);

  repository.seed(context.tenantId, leadInput({ name: "Alpha", email: "alpha@acme.test", company: "Acme" }));
  repository.seed(context.tenantId, leadInput({ name: "Beta", email: "beta@acme.test", company: "Acme" }));
  repository.seed(context.tenantId, leadInput({ name: "Gamma", email: "gamma@other.test", company: "Other", status: "contacted" }));
  repository.seed(otherTenantId, leadInput({ name: "Foreign", email: "foreign@acme.test", company: "Acme" }));

  await withLeadServer(context.auth, repository, async (baseUrl) => {
    const pageOne = await fetch(
      `${baseUrl}/api/leads?page=1&limit=1&q=acme&status=new&sortBy=name&sortOrder=asc`,
      { headers: authHeaders(context.token) },
    );
    assert.equal(pageOne.status, 200);
    const first = await pageOne.json();
    assert.equal(first.leads.length, 1);
    assert.equal(first.leads[0].name, "Alpha");
    assert.deepEqual(first.pagination, {
      page: 1,
      limit: 1,
      total: 2,
      totalPages: 2,
    });

    const pageTwo = await fetch(
      `${baseUrl}/api/leads?page=2&limit=1&q=acme&status=new&sortBy=name&sortOrder=asc`,
      { headers: authHeaders(context.token) },
    );
    const second = await pageTwo.json();
    assert.equal(second.leads[0].name, "Beta");

    const foreignId = [...repository.leads.values()].find(
      (lead) => lead.tenantId === otherTenantId,
    )?.id;
    assert.ok(foreignId);
    const foreign = await fetch(`${baseUrl}/api/leads/${foreignId}`, {
      headers: authHeaders(context.token),
    });
    assert.equal(foreign.status, 404);
  });
});

test("lead update and soft-delete are tenant-scoped and hide deleted records", async () => {
  const repository = new MemoryLeadRepository();
  const context = await createTestContext();
  const lead = repository.seed(context.tenantId, leadInput());

  await withLeadServer(context.auth, repository, async (baseUrl) => {
    const update = await fetch(`${baseUrl}/api/leads/${lead.id}`, {
      method: "PATCH",
      headers: authHeaders(context.token),
      body: JSON.stringify({ name: "Updated Name", email: " UPDATED@EXAMPLE.COM " }),
    });
    assert.equal(update.status, 200);
    const updated = await update.json();
    assert.equal(updated.name, "Updated Name");
    assert.equal(updated.email, "updated@example.com");

    const deleted = await fetch(`${baseUrl}/api/leads/${lead.id}`, {
      method: "DELETE",
      headers: authHeaders(context.token),
    });
    assert.equal(deleted.status, 204);

    const hidden = await fetch(`${baseUrl}/api/leads/${lead.id}`, {
      headers: authHeaders(context.token),
    });
    assert.equal(hidden.status, 404);

    const listing = await fetch(`${baseUrl}/api/leads`, {
      headers: authHeaders(context.token),
    });
    assert.equal((await listing.json()).leads.length, 0);
  });
});

test("JSON lead import records imported, invalid, duplicate, and partial outcomes", async () => {
  const repository = new MemoryLeadRepository();
  const context = await createTestContext();
  repository.seed(context.tenantId, leadInput({ email: "existing@example.com" }));

  await withLeadServer(context.auth, repository, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/leads/import`, {
      method: "POST",
      headers: authHeaders(context.token),
      body: JSON.stringify({
        leads: [
          {
            name: "New Lead",
            email: "New@Example.com",
            company: "New Co",
          },
          {
            name: "Missing Email",
            email: "not-an-email",
            company: "Bad Co",
          },
          {
            name: "Oversized Email",
            email: `${"a".repeat(314)}@x.comz`,
            company: "Bad Co",
          },
          {
            name: "Duplicate In File",
            email: "new@example.com",
            company: "New Co",
          },
          {
            name: "Existing Lead",
            email: "existing@example.com",
            company: "Example Corp",
          },
        ],
      }),
    });

    assert.equal(response.status, 200);
    const summary = await response.json();
    assert.equal(summary.total, 5);
    assert.equal(summary.imported, 1);
    assert.equal(summary.invalid, 2);
    assert.equal(summary.skipped, 2);
    assert.deepEqual(
      summary.results.map((result: { status: string }) => result.status),
      ["imported", "invalid", "invalid", "skipped", "skipped"],
    );
    assert.equal(summary.results[0].lead.email, "new@example.com");
    assert.equal(repository.imports.size, 1);
    assert.equal([...repository.imports.values()][0]?.status, "completed");
    assert.equal(repository.importRows.length, 5);
    assert.equal(repository.importRows[2]?.normalizedEmail, null);
    assert.equal(repository.importRows[2]?.rawEmail?.length, 320);
  });
});

test("CSV lead import accepts the documented columns", async () => {
  const repository = new MemoryLeadRepository();
  const context = await createTestContext();
  await withLeadServer(context.auth, repository, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/leads/import`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${context.token}`,
        "content-type": "text/csv",
      },
      body: 'name,email,company,role,status\n"Jamie, Lee",JAMIE@example.com,Example Inc,Director,new',
    });
    assert.equal(response.status, 200);
    const summary = await response.json();
    assert.equal(summary.imported, 1);
    assert.equal(summary.results[0].lead.name, "Jamie, Lee");
  });
});
