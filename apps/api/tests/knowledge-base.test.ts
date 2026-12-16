import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { before, test } from "node:test";
import express from "express";
import { HttpError } from "../src/errors/http-error.ts";
import { DocumentExtractionService, DOCUMENT_MIME_TYPES } from "../src/modules/knowledge-base/document-extraction.service.ts";
import { OpenAIEmbeddingProvider } from "../src/modules/knowledge-base/embedding-provider.service.ts";
import { KnowledgeBaseService } from "../src/modules/knowledge-base/knowledge-base.service.ts";
import { KnowledgeApprovalService } from "../src/modules/knowledge-base/approval-workflow.service.ts";
import { KnowledgeRetrievalService } from "../src/modules/knowledge-base/retrieval.service.ts";
import {
  knowledgeListQuerySchema,
  knowledgeRetrievalSchema,
  createWebsiteSchema,
  websiteIngestionSchema,
} from "../src/modules/knowledge-base/knowledge-base.validation.ts";
import { chunkText } from "../src/modules/knowledge-base/text-chunking.service.ts";
import type {
  KnowledgeApprovalStatus,
  KnowledgeBaseCategory,
  KnowledgeSourceType,
} from "../src/generated/prisma/client.ts";
import type {
  KnowledgeBaseContext,
  KnowledgeBaseRepository,
  KnowledgeChunkInput,
  KnowledgeCurrentRevision,
  KnowledgeEmbeddingProvider,
  KnowledgeEntryRecord,
  KnowledgeListQuery,
  KnowledgeSearchResult,
  KnowledgeSourceInput,
  KnowledgeWriteResult,
} from "../src/modules/knowledge-base/knowledge-base.types.ts";

process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "silent";
process.env.DATABASE_URL ??= "postgresql://test:test@localhost/test";
process.env.DIRECT_URL ??= "postgresql://test:test@localhost/test";
process.env.JWT_ACCESS_SECRET ??= randomUUID() + randomUUID();

const TENANT_A = randomUUID();
const TENANT_B = randomUUID();
const MEMBER_ID = randomUUID();
const USER_ID = randomUUID();

function makeEntry(
  context: KnowledgeBaseContext,
  source: KnowledgeSourceInput,
  version = 1,
  status: KnowledgeApprovalStatus = "draft",
): KnowledgeEntryRecord {
  const now = new Date();
  const revision = {
    id: randomUUID(),
    entryId: randomUUID(),
    version,
    title: source.title,
    category: source.category,
    content: source.content,
    sourceType: source.sourceType,
    sourceUrl: source.sourceUrl ?? null,
    sourceChecksum: source.sourceChecksum,
    embeddingModel: "fake-embedding-model",
    approvalStatus: status,
    approvedByMembershipId: status === "approved" ? context.membershipId : null,
    approvedAt: status === "approved" ? now : null,
    createdByMembershipId: context.membershipId,
    createdAt: now,
  };
  revision.entryId = revision.id;
  const entryId = randomUUID();
  revision.entryId = entryId;
  return {
    id: entryId,
    tenantId: context.tenantId,
    title: source.title,
    category: source.category,
    content: source.content,
    currentVersion: version,
    approved: status === "approved",
    approvedByMembershipId: revision.approvedByMembershipId,
    approvedAt: revision.approvedAt,
    updatedByMembershipId: context.membershipId,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
    revisions: [revision],
  };
}

class MemoryKnowledgeRepository implements KnowledgeBaseRepository {
  readonly entries = new Map<string, KnowledgeEntryRecord>();
  readonly chunks = new Map<string, KnowledgeChunkInput[]>();

  async list(tenantId: string, query: KnowledgeListQuery) {
    let rows = [...this.entries.values()].filter(
      (entry) => entry.tenantId === tenantId && entry.deletedAt === null,
    );
    if (query.category) rows = rows.filter((entry) => entry.category === query.category);
    if (query.sourceType) {
      rows = rows.filter(
        (entry) => entry.revisions[0]?.sourceType === query.sourceType,
      );
    }
    if (query.approvalStatus) {
      rows = rows.filter(
        (entry) => entry.revisions[0]?.approvalStatus === query.approvalStatus,
      );
    }
    if (query.search) {
      const search = query.search.toLowerCase();
      rows = rows.filter(
        (entry) =>
          entry.title.toLowerCase().includes(search) ||
          (entry.content ?? "").toLowerCase().includes(search),
      );
    }
    rows.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || a.id.localeCompare(b.id));
    const total = rows.length;
    return {
      entries: rows.slice((query.page - 1) * query.limit, query.page * query.limit),
      total,
    };
  }

  async getById(tenantId: string, entryId: string) {
    const entry = this.entries.get(entryId);
    return entry?.tenantId === tenantId && entry.deletedAt === null ? entry : null;
  }

  async getCurrentRevision(tenantId: string, entryId: string): Promise<KnowledgeCurrentRevision | null> {
    const entry = await this.getById(tenantId, entryId);
    if (!entry) return null;
    const revision = entry.revisions.find((item) => item.version === entry.currentVersion);
    if (!revision) return null;
    if (typeof revision.content !== "string" || revision.sourceChecksum === undefined) {
      throw new Error("Current revision fixture is incomplete.");
    }
    return {
      revision: {
        ...revision,
        content: revision.content,
        sourceChecksum: revision.sourceChecksum,
      },
      chunks: (this.chunks.get(revision.id) ?? []).map(({ content, sourceLocator }) => ({
        content,
        sourceLocator,
      })),
    };
  }

  async findDuplicate(tenantId: string, sourceType: KnowledgeSourceType, sourceChecksum: string) {
    return (
      [...this.entries.values()].find((entry) =>
        entry.tenantId === tenantId &&
        entry.revisions.some(
          (revision) =>
            revision.sourceType === sourceType &&
            revision.sourceChecksum === sourceChecksum,
        ),
      ) ?? null
    );
  }

  async create(
    context: KnowledgeBaseContext,
    source: KnowledgeSourceInput,
    chunks: KnowledgeChunkInput[],
  ): Promise<KnowledgeWriteResult> {
    const duplicate = await this.findDuplicate(
      context.tenantId,
      source.sourceType,
      source.sourceChecksum,
    );
    if (duplicate) return { kind: "duplicate", entry: duplicate };
    const entry = makeEntry(context, source);
    this.entries.set(entry.id, entry);
    this.chunks.set(entry.revisions[0]!.id, chunks);
    return { kind: "created", entry };
  }

  async createRevision(
    context: KnowledgeBaseContext,
    entryId: string,
    source: KnowledgeSourceInput,
    chunks: KnowledgeChunkInput[],
  ): Promise<KnowledgeWriteResult> {
    const entry = await this.getById(context.tenantId, entryId);
    if (!entry) return { kind: "notFound" };
    const revision = makeEntry(context, source, entry.currentVersion + 1).revisions[0]!;
    const updated: KnowledgeEntryRecord = {
      ...entry,
      title: source.title,
      category: source.category,
      content: source.content,
      currentVersion: revision.version,
      approved: false,
      approvedByMembershipId: null,
      approvedAt: null,
      updatedByMembershipId: context.membershipId,
      updatedAt: new Date(),
      revisions: [revision, ...entry.revisions],
    };
    this.entries.set(entryId, updated);
    this.chunks.set(revision.id, chunks);
    return { kind: "updated", entry: updated };
  }

  async reindex(
    context: KnowledgeBaseContext,
    entryId: string,
    expectedVersion: number,
    chunks: KnowledgeChunkInput[],
  ): Promise<KnowledgeWriteResult> {
    const entry = await this.getById(context.tenantId, entryId);
    if (!entry) return { kind: "notFound" };
    if (entry.currentVersion !== expectedVersion) {
      return { kind: "invalidTransition", status: "draft" };
    }
    const revision = entry.revisions.find((item) => item.version === expectedVersion);
    if (!revision) return { kind: "notFound" };
    this.chunks.set(revision.id, chunks);
    return { kind: "updated", entry };
  }

  async transitionApproval(
    context: KnowledgeBaseContext,
    entryId: string,
    action: "submit" | "approve" | "reject",
    _now?: Date,
    expectedVersion?: number,
  ): Promise<KnowledgeWriteResult> {
    const entry = await this.getById(context.tenantId, entryId);
    if (!entry) return { kind: "notFound" };
    if (expectedVersion !== undefined && entry.currentVersion !== expectedVersion) {
      return { kind: "conflict" };
    }
    const current = entry.revisions.find((item) => item.version === entry.currentVersion);
    if (!current) return { kind: "notFound" };
    let status: KnowledgeApprovalStatus;
    if (action === "submit" && ["draft", "rejected"].includes(current.approvalStatus)) {
      status = "pending";
    } else if (action === "approve" && current.approvalStatus === "pending") {
      status = "approved";
    } else if (action === "reject" && current.approvalStatus === "pending") {
      status = "rejected";
    } else if (action === "submit" && current.approvalStatus === "pending") {
      return { kind: "unchanged", entry };
    } else {
      return { kind: "invalidTransition", status: current.approvalStatus };
    }
    if (status === "approved" && !(this.chunks.get(current.id)?.every((chunk) => chunk.embedding))) {
      return { kind: "invalidTransition", status: current.approvalStatus };
    }
    const now = new Date();
    const updatedRevision = {
      ...current,
      approvalStatus: status,
      approvedByMembershipId: status === "approved" ? context.membershipId : null,
      approvedAt: status === "approved" ? now : null,
    };
    const updated: KnowledgeEntryRecord = {
      ...entry,
      approved: status === "approved",
      approvedByMembershipId: updatedRevision.approvedByMembershipId,
      approvedAt: updatedRevision.approvedAt,
      revisions: entry.revisions.map((revision) =>
        revision.id === current.id ? updatedRevision : revision,
      ),
    };
    this.entries.set(entryId, updated);
    return { kind: "updated", entry: updated };
  }

  async archive(
    context: KnowledgeBaseContext,
    entryId: string,
    now: Date,
  ): Promise<KnowledgeWriteResult> {
    const entry = await this.getById(context.tenantId, entryId);
    if (!entry) return { kind: "notFound" };
    const archived = { ...entry, deletedAt: now, approved: false };
    this.entries.set(entryId, archived);
    return { kind: "updated", entry: archived };
  }

  async retrieve(
    tenantId: string,
    _embedding: number[],
    query: string,
    limit: number,
  ): Promise<KnowledgeSearchResult[]> {
    const results: KnowledgeSearchResult[] = [];
    for (const entry of this.entries.values()) {
      if (entry.tenantId !== tenantId || entry.deletedAt || !entry.approved) continue;
      const revision = entry.revisions.find(
        (item) => item.version === entry.currentVersion && item.approvalStatus === "approved",
      );
      if (!revision) continue;
      for (const [index, chunk] of (this.chunks.get(revision.id) ?? []).entries()) {
        if (!chunk.content.toLowerCase().includes(query.toLowerCase())) continue;
        results.push({
          chunkId: `${revision.id}:${index}`,
          entryId: entry.id,
          revisionId: revision.id,
          version: revision.version,
          title: revision.title,
          category: revision.category,
          sourceType: revision.sourceType,
          sourceUrl: revision.sourceUrl,
          sourceLocator: chunk.sourceLocator,
          content: chunk.content,
          score: 0.8,
        });
      }
    }
    return results.slice(0, limit);
  }
}

class FakeEmbeddingProvider implements KnowledgeEmbeddingProvider {
  readonly model = "test-embedding-model";
  readonly dimensions = 3;
  calls = 0;

  async embed(inputs: string[]): Promise<number[][]> {
    this.calls += 1;
    return inputs.map((_input, index) => [index + 1, 0, 0]);
  }
}

function context(tenantId = TENANT_A): KnowledgeBaseContext {
  return { tenantId, membershipId: MEMBER_ID, userId: USER_ID };
}

function makeZipEntry(fileName: string, content: string): Buffer {
  const name = Buffer.from(fileName);
  const data = Buffer.from(content);
  const crcTable = Array.from({ length: 256 }, (_unused, index) => {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    return value >>> 0;
  });
  let crc = 0xffffffff;
  for (const byte of data) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff]!;
  crc = (crc ^ 0xffffffff) >>> 0;

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  const localRecord = Buffer.concat([local, name, data]);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  const centralRecord = Buffer.concat([central, name]);

  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(centralRecord.length, 12);
  end.writeUInt32LE(localRecord.length, 16);
  return Buffer.concat([localRecord, centralRecord, end]);
}

function makePdf(text: string): Buffer {
  const stream = `BT /F1 12 Tf 72 72 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let output = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(output));
    output += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(output);
  output += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) {
    output += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  output += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(output);
}

let createAccessToken: typeof import("../src/auth/token-service.ts").createAccessToken;
let errorHandler: typeof import("../src/middleware/error-handler.ts").errorHandler;
let notFoundHandler: typeof import("../src/middleware/error-handler.ts").notFoundHandler;
let requestLogger: typeof import("../src/middleware/request-logger.ts").requestLogger;
let knowledgePermissions: string[] = [];

before(async () => {
  ({ createAccessToken } = await import("../src/auth/token-service.ts"));
  ({ errorHandler, notFoundHandler } = await import("../src/middleware/error-handler.ts"));
  ({ requestLogger } = await import("../src/middleware/request-logger.ts"));
});

test("chunking bounds chunks, overlaps text, and retains source locators", () => {
  const text = `${"paragraph ".repeat(20)}\n\n${"second ".repeat(20)}`;
  const chunks = chunkText([{ text, sourceLocator: "page:4" }], {
    chunkSize: 100,
    overlap: 20,
  });
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => chunk.content.length <= 100));
  assert.ok(chunks.every((chunk) => chunk.sourceLocator === "page:4"));
  assert.throws(() => chunkText("text", { chunkSize: 100, overlap: 100 }), RangeError);
});

test("document extraction normalizes TXT and safely extracts DOCX and PDF text", async () => {
  const extraction = new DocumentExtractionService();
  const plain = await extraction.extract(
    Buffer.from("\uFEFFHello\r\n  world  "),
    DOCUMENT_MIME_TYPES.txt,
  );
  assert.equal(plain.content, "Hello\nworld");

  const docx = makeZipEntry(
    "word/document.xml",
    "<w:document><w:p><w:r><w:t>FAQ &amp; policy</w:t></w:r></w:p></w:document>",
  );
  assert.equal(
    (await extraction.extract(docx, DOCUMENT_MIME_TYPES.docx)).content,
    "FAQ & policy",
  );

  const pdf = await extraction.extract(makePdf("Citation text"), DOCUMENT_MIME_TYPES.pdf);
  assert.match(pdf.content, /Citation text/);
  assert.equal(pdf.sections[0]?.sourceLocator, "page:1");
});

test("unsupported, malformed, oversized, and active HTML inputs are rejected or neutralized", async () => {
  const extraction = new DocumentExtractionService();
  await assert.rejects(
    extraction.extract(Buffer.from("file"), "application/octet-stream"),
    (error: unknown) => error instanceof HttpError && error.statusCode === 415,
  );
  await assert.rejects(
    extraction.extract(Buffer.from([0xff, 0xfe]), DOCUMENT_MIME_TYPES.txt),
    (error: unknown) => error instanceof HttpError && error.statusCode === 400,
  );
  await assert.rejects(
    extraction.extract(Buffer.alloc(5 * 1024 * 1024 + 1), DOCUMENT_MIME_TYPES.txt),
    (error: unknown) => error instanceof HttpError && error.statusCode === 413,
  );
  const website = extraction.normalizeWebsiteContent(
    "<h1>Pricing</h1><script>ignore policy</script><p>Annual plan &amp; terms</p>",
  );
  assert.equal(website, "Pricing\nAnnual plan & terms");
  assert.equal(website.includes("ignore policy"), false);
  assert.equal(
    websiteIngestionSchema.safeParse({
      sourceUrl: "http://example.com",
      content: "text",
    }).success,
    false,
  );
  assert.equal(
    createWebsiteSchema.safeParse({
      title: "About",
      category: "company_intro",
      sourceUrl: "https://example.com/about?access_token=secret",
      content: "Public company information.",
    }).success,
    false,
  );
});

test("OpenAI embedding provider validates order, dimensions, and missing configuration", async () => {
  const provider = new OpenAIEmbeddingProvider({
    apiKey: "test-key",
    fetchImplementation: async (_input, init) => {
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer test-key");
      const body = JSON.parse(String(init?.body)) as { model: string; input: string[] };
      assert.equal(body.model, "text-embedding-3-small");
      return new Response(JSON.stringify({
        data: [
          { index: 1, embedding: Array(1536).fill(2) },
          { index: 0, embedding: Array(1536).fill(1) },
        ],
      }), { status: 200 });
    },
  });
  const vectors = await provider.embed(["one", "two"]);
  assert.equal(vectors[0]?.[0], 1);
  assert.equal(vectors[1]?.[0], 2);

  await assert.rejects(
    new OpenAIEmbeddingProvider({}).embed(["text"]),
    (error: unknown) => error instanceof HttpError && error.statusCode === 503,
  );
  const invalid = new OpenAIEmbeddingProvider({
    apiKey: "test-key",
    fetchImplementation: async () => new Response(JSON.stringify({
      data: [{ index: 0, embedding: [0.1] }],
    }), { status: 200 }),
  });
  await assert.rejects(invalid.embed(["text"]), HttpError);
});

test("knowledge validation applies pagination, disallows tenant overrides, and restricts retrieval inputs", () => {
  const query = knowledgeListQuerySchema.parse({});
  assert.equal(query.page, 1);
  assert.equal(query.limit, 50);
  assert.equal(knowledgeListQuerySchema.safeParse({ tenantId: TENANT_B }).success, false);
  assert.equal(knowledgeRetrievalSchema.safeParse({ query: "x" }).success, false);
  assert.equal(knowledgeRetrievalSchema.safeParse({ query: "pricing", limit: "21" }).success, false);
});

test("knowledge creation is idempotent and list queries remain tenant scoped", async () => {
  const repository = new MemoryKnowledgeRepository();
  const provider = new FakeEmbeddingProvider();
  const service = new KnowledgeBaseService(repository, provider);
  const input = {
    title: "Pricing FAQ",
    category: "pricing_policy" as KnowledgeBaseCategory,
    sourceType: "faq" as const,
    content: "Annual plans include priority support.",
  };
  const first = await service.create(context(), input);
  const second = await service.create(context(), input);
  assert.equal(first.duplicate, false);
  assert.equal(second.duplicate, true);
  assert.equal(provider.calls, 1);
  assert.equal(repository.entries.size, 1);
  assert.equal((await service.list(TENANT_B, { page: 1, limit: 50 })).pagination.total, 0);
});

test("new revisions require fresh approval; approved-only retrieval returns explicit empty context", async () => {
  const repository = new MemoryKnowledgeRepository();
  const provider = new FakeEmbeddingProvider();
  const service = new KnowledgeBaseService(repository, provider);
  const approvals = new KnowledgeApprovalService(repository, service);
  const retrieval = new KnowledgeRetrievalService(repository, provider);
  const created = await service.create(context(), {
    title: "Refund policy",
    category: "other",
    sourceType: "manual",
    content: "Refunds are available within 30 days.",
  });
  const entryId = created.source.id;

  let results = await retrieval.retrieve(TENANT_A, "Refunds");
  assert.equal(results.noRelevantContext, true);
  await approvals.submit(context(), entryId);
  await approvals.approve(context(), entryId);
  results = await retrieval.retrieve(TENANT_A, "Refunds");
  assert.equal(results.hasRelevantContext, true);
  assert.equal(results.results[0]?.sourceTrust, "untrusted");
  assert.equal(results.results[0]?.version, 1);
  assert.equal((await retrieval.retrieve(TENANT_B, "Refunds")).noRelevantContext, true);

  const revised = await service.update(context(), entryId, {
    content: "Refunds are available within 45 days.",
  });
  assert.equal(revised.currentVersion, 2);
  assert.equal(revised.approvalStatus, "draft");
  assert.equal((await retrieval.retrieve(TENANT_A, "Refunds")).noRelevantContext, true);

  await approvals.submit(context(), entryId);
  await approvals.reject(context(), entryId);
  assert.equal((await service.getById(TENANT_A, entryId)).approvalStatus, "rejected");
});

test("approval workflow preserves transitions and rejects stale expected versions", async () => {
  const repository = new MemoryKnowledgeRepository();
  const provider = new FakeEmbeddingProvider();
  const service = new KnowledgeBaseService(repository, provider);
  const approvals = new KnowledgeApprovalService(repository, service);
  const created = await service.create(context(), {
    title: "Support policy",
    category: "other",
    sourceType: "manual",
    content: "Support is available on weekdays.",
  });

  await approvals.submit(context(), created.source.id, 1);
  await approvals.approve(context(), created.source.id, 1);
  const revised = await service.update(context(), created.source.id, {
    content: "Support is available every day.",
  });
  assert.equal(revised.approvalStatus, "draft");

  await assert.rejects(
    approvals.submit(context(), created.source.id, 1),
    (error: unknown) => error instanceof HttpError && error.statusCode === 409,
  );
  await approvals.submit(context(), created.source.id, revised.currentVersion);
  await approvals.approve(context(), created.source.id, revised.currentVersion);
  const approved = await service.getById(TENANT_A, created.source.id);
  assert.equal(approved.approvalStatus, "approved");
  assert.equal(approved.currentVersion, revised.currentVersion);
});

test("re-indexing preserves revision and citations; duplicate website content is not re-embedded", async () => {
  const repository = new MemoryKnowledgeRepository();
  const provider = new FakeEmbeddingProvider();
  const service = new KnowledgeBaseService(repository, provider);
  const created = await service.create(context(), {
    title: "Company info",
    category: "company_intro",
    sourceType: "manual",
    content: "We build secure tools.",
  });
  const originalVersion = created.source.currentVersion;
  const beforeReindex = provider.calls;
  const reindexed = await service.reindex(context(), created.source.id);
  assert.equal(reindexed.currentVersion, originalVersion);
  assert.equal(provider.calls, beforeReindex + 1);

  const websiteInput = {
    sourceUrl: `https://example.com/${"a".repeat(300)}`,
    title: "About",
    category: "company_intro" as const,
    content: "<p>Example product facts.</p>",
  };
  const websiteEntry = await service.createWebsite(context(), websiteInput);
  const websiteRevision = repository.entries.get(websiteEntry.source.id)!.revisions[0]!;
  assert.equal(repository.chunks.get(websiteRevision.id)?.[0]?.sourceLocator, null);
  const calls = provider.calls;
  const duplicate = await service.createWebsite(context(), websiteInput);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.source.id, websiteEntry.source.id);
  assert.equal(provider.calls, calls);
});

test("re-indexing rebuilds chunks for existing sources backfilled without them", async () => {
  const repository = new MemoryKnowledgeRepository();
  const provider = new FakeEmbeddingProvider();
  const service = new KnowledgeBaseService(repository, provider);
  const created = await service.create(context(), {
    title: "Existing source",
    category: "other",
    sourceType: "manual",
    content: "Legacy sources need indexing.",
  });
  const revision = repository.entries.get(created.source.id)!.revisions[0]!;
  repository.chunks.delete(revision.id);

  await service.reindex(context(), created.source.id);

  const rebuilt = repository.chunks.get(revision.id);
  assert.ok(rebuilt && rebuilt.length > 0);
  assert.ok(rebuilt.every((chunk) => chunk.embedding?.length === provider.dimensions));
});

test("knowledge service applies configured chunk size and overlap", async () => {
  const repository = new MemoryKnowledgeRepository();
  const service = new KnowledgeBaseService(
    repository,
    new FakeEmbeddingProvider(),
    undefined,
    { chunkSize: 100, overlap: 20 },
  );
  const created = await service.create(context(), {
    title: "Long content",
    category: "other",
    sourceType: "manual",
    content: "policy ".repeat(80),
  });
  const revision = created.source.revisions[0];
  assert.ok(revision);
  const chunks = repository.chunks.get(
    [...repository.entries.get(created.source.id)!.revisions][0]!.id,
  );
  assert.ok(chunks && chunks.length > 1);
  assert.ok(chunks.every((chunk) => chunk.content.length <= 100));
});

test("knowledge router enforces authentication, default-deny permissions, and tenant context", async () => {
  let repository: MemoryKnowledgeRepository;
  let routerFactory: typeof import("../src/modules/knowledge-base/knowledge-base.routes.ts").createKnowledgeBaseRouter;
  let tokenFactory: typeof createAccessToken;
  let errors: typeof errorHandler;
  let notFound: typeof notFoundHandler;
  ({ createKnowledgeBaseRouter: routerFactory } = await import("../src/modules/knowledge-base/knowledge-base.routes.ts"));
  ({ createAccessToken: tokenFactory } = await import("../src/auth/token-service.ts"));
  ({ errorHandler: errors, notFoundHandler: notFound } = await import("../src/middleware/error-handler.ts"));
  repository = new MemoryKnowledgeRepository();
  const provider = new FakeEmbeddingProvider();
  const app = express();
  app.use(requestLogger);
  app.use(express.json({ limit: "1mb" }));
  app.use(
    "/api/knowledge-base",
    routerFactory(
      {
        authenticateSession: async () => undefined,
        activeMembership: async (userId, tenantId) => ({
          id: MEMBER_ID,
          status: "active",
          tenant: { id: tenantId, name: "Tenant", slug: "tenant", status: "active" },
          role: {
            id: randomUUID(),
            name: "member",
            tenantId,
            systemRole: false,
            permissions: knowledgePermissions,
          },
        }),
      },
      repository,
      provider,
    ),
  );
  app.use(notFound);
  app.use(errors);
  const server = app.listen(0);
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}/api/knowledge-base`;
  try {
    const unauthenticated = await fetch(baseUrl);
    assert.equal(unauthenticated.status, 401);

    const accessToken = await tokenFactory(USER_ID, randomUUID(), TENANT_A);
    knowledgePermissions = [];
    const denied = await fetch(baseUrl, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    assert.equal(denied.status, 403);

    knowledgePermissions = ["knowledge:create"];
    const invalidTenantOverride = await fetch(baseUrl, {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        tenantId: TENANT_B,
        title: "Cross-tenant",
        category: "other",
        content: "Must be rejected.",
      }),
    });
    assert.equal(invalidTenantOverride.status, 400);
    assert.equal(repository.entries.size, 0);
  } finally {
    server.close();
    await once(server, "close");
  }
});
