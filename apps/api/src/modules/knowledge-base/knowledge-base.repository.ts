import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "../../generated/prisma/client.ts";
import { HttpError } from "../../errors/http-error.ts";
import type {
  KnowledgeApprovalStatus,
} from "../../generated/prisma/client.ts";
import type {
  KnowledgeBaseContext,
  KnowledgeBaseRepository,
  KnowledgeChunkInput,
  KnowledgeBaseTransaction,
  KnowledgeEntryRecord,
  KnowledgeListQuery,
  KnowledgeSearchResult,
  KnowledgeSourceInput,
  KnowledgeWriteResult,
} from "./knowledge-base.types.ts";

const listSelect = {
  id: true,
  tenantId: true,
  title: true,
  category: true,
  currentVersion: true,
  approved: true,
  approvedByMembershipId: true,
  approvedAt: true,
  updatedByMembershipId: true,
  deletedAt: true,
  createdAt: true,
  updatedAt: true,
  revisions: {
    orderBy: { version: "desc" as const },
    take: 1,
    select: {
      id: true,
      entryId: true,
      version: true,
      title: true,
      category: true,
      sourceType: true,
      sourceUrl: true,
      embeddingModel: true,
      approvalStatus: true,
      approvedByMembershipId: true,
      approvedAt: true,
      createdByMembershipId: true,
      createdAt: true,
    },
  },
} satisfies Prisma.KnowledgeBaseEntrySelect;

const detailsSelect = {
  ...listSelect,
  content: true,
  revisions: {
    orderBy: { version: "desc" as const },
    take: 100,
    select: listSelect.revisions.select,
  },
} satisfies Prisma.KnowledgeBaseEntrySelect;

const currentRevisionSelect = {
  ...listSelect.revisions.select,
  content: true,
  sourceChecksum: true,
} satisfies Prisma.KnowledgeBaseRevisionSelect;

interface LockedRow {
  id: string;
}

interface SearchPageRow {
  id: string;
  total: bigint;
}

interface SearchCountRow {
  total: bigint;
}

interface VectorCounts {
  total: bigint;
  embedded: bigint;
}

interface UpdatedAtRow {
  latest: Date;
}

function vectorLiteral(vector: number[]): string {
  return `[${vector.join(",")}]`;
}

function insertChunkSql(
  tenantId: string,
  revisionId: string,
  chunks: KnowledgeChunkInput[],
): Prisma.Sql {
  const rows = chunks.map(
    (chunk, ordinal) => Prisma.sql`(
      ${randomUUID()}::uuid,
      ${tenantId}::uuid,
      ${revisionId}::uuid,
      ${ordinal},
      ${chunk.content},
      ${chunk.sourceLocator},
      ${vectorLiteral(chunk.embedding)}::vector,
      now()
    )`,
  );
  return Prisma.sql`
    INSERT INTO "KnowledgeBaseChunk"
      ("id", "tenantId", "revisionId", "ordinal", "content", "sourceLocator", "embedding", "createdAt")
    VALUES ${Prisma.join(rows)}
  `;
}

async function lockActor(
  transaction: Prisma.TransactionClient,
  context: KnowledgeBaseContext,
): Promise<boolean> {
  // Tenant-first locking serializes rules-version timestamps and avoids entry/tenant lock inversion.
  const tenantRows = await transaction.$queryRaw<LockedRow[]>`
    SELECT "id"
    FROM "Tenant"
    WHERE "id" = ${context.tenantId}::uuid
      AND "status" = 'active'
    FOR UPDATE
  `;
  if (tenantRows.length !== 1) return false;

  const rows = await transaction.$queryRaw<LockedRow[]>`
    SELECT m."id"
    FROM "Membership" AS m
    INNER JOIN "User" AS u ON u."id" = m."userId"
    WHERE m."id" = ${context.membershipId}::uuid
      AND m."tenantId" = ${context.tenantId}::uuid
      AND m."userId" = ${context.userId}::uuid
      AND m."status" = 'active'
      AND u."status" = 'active'
    FOR SHARE OF m, u
  `;
  return rows.length === 1;
}

async function lockEntry(
  transaction: Prisma.TransactionClient,
  tenantId: string,
  entryId: string,
): Promise<boolean> {
  const rows = await transaction.$queryRaw<LockedRow[]>`
    SELECT "id"
    FROM "KnowledgeBaseEntry"
    WHERE "id" = ${entryId}::uuid
      AND "tenantId" = ${tenantId}::uuid
      AND "deletedAt" IS NULL
    FOR UPDATE
  `;
  return rows.length === 1;
}

function auditData(input: {
  context: KnowledgeBaseContext;
  entryId: string;
  event: string;
  beforeMetadata: Prisma.InputJsonObject;
  afterMetadata: Prisma.InputJsonObject;
  now: Date;
}) {
  return {
    tenantId: input.context.tenantId,
    actorType: "user" as const,
    actorMembershipId: input.context.membershipId,
    event: input.event,
    outcome: "Updated" as const,
    source: "user" as const,
    beforeMetadata: input.beforeMetadata,
    afterMetadata: { entryId: input.entryId, ...input.afterMetadata },
    timestamp: input.now,
  };
}

async function readEntry(
  transaction: Prisma.TransactionClient,
  tenantId: string,
  entryId: string,
): Promise<KnowledgeEntryRecord | null> {
  return transaction.knowledgeBaseEntry.findFirst({
    where: { id: entryId, tenantId, deletedAt: null },
    select: detailsSelect,
  });
}

async function ensureActor(
  transaction: Prisma.TransactionClient,
  context: KnowledgeBaseContext,
): Promise<void> {
  if (!(await lockActor(transaction, context))) {
    throw new HttpError(403, "An active tenant membership is required.");
  }
}

async function writeChunks(
  transaction: Prisma.TransactionClient,
  tenantId: string,
  revisionId: string,
  chunks: KnowledgeChunkInput[],
): Promise<void> {
  if (chunks.length === 0) throw new Error("Cannot persist an empty chunk set.");
  await transaction.$executeRaw(insertChunkSql(tenantId, revisionId, chunks));
}

function entrySelectForDuplicate() {
  return { entry: { select: detailsSelect } };
}

async function nextKnowledgeTimestamp(
  transaction: Prisma.TransactionClient,
  tenantId: string,
  candidate: Date,
): Promise<Date> {
  const rows = await transaction.$queryRaw<UpdatedAtRow[]>`
    SELECT GREATEST(
      t."createdAt",
      COALESCE(
        (SELECT MAX(e."updatedAt") FROM "KnowledgeBaseEntry" AS e WHERE e."tenantId" = t."id"),
        t."createdAt"
      ),
      COALESCE(
        (SELECT MAX(r."updatedAt") FROM "IntentRule" AS r WHERE r."tenantId" = t."id"),
        t."createdAt"
      )
    ) AS "latest"
    FROM "Tenant" AS t
    WHERE t."id" = ${tenantId}::uuid
      AND t."status" = 'active'
  `;
  const latest = rows[0]?.latest;
  if (!latest) throw new HttpError(403, "An active tenant is required.");
  return new Date(Math.max(candidate.getTime(), latest.getTime() + 1));
}

export class PrismaKnowledgeBaseRepository implements KnowledgeBaseRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async list(tenantId: string, query: KnowledgeListQuery) {
    return this.prisma.$transaction(async (transaction) => {
      const filters: Prisma.Sql[] = [
        Prisma.sql`e."tenantId" = ${tenantId}::uuid`,
        Prisma.sql`e."deletedAt" IS NULL`,
        Prisma.sql`r."tenantId" = e."tenantId"`,
        Prisma.sql`r."entryId" = e."id"`,
        Prisma.sql`r."version" = e."currentVersion"`,
      ];
      if (query.category) {
        filters.push(
          Prisma.sql`e."category" = ${query.category}::"KnowledgeBaseCategory"`,
        );
      }
      if (query.sourceType) {
        filters.push(
          Prisma.sql`r."sourceType" = ${query.sourceType}::"KnowledgeSourceType"`,
        );
      }
      if (query.approvalStatus) {
        filters.push(
          Prisma.sql`r."approvalStatus" = ${query.approvalStatus}::"KnowledgeApprovalStatus"`,
        );
      }
      if (query.search) {
        filters.push(Prisma.sql`(
          strpos(lower(e."title"), lower(${query.search})) > 0
          OR strpos(lower(r."content"), lower(${query.search})) > 0
        )`);
      }
      const where = Prisma.join(filters, " AND ");
      const [countRows, pageRows] = await Promise.all([
        transaction.$queryRaw<SearchCountRow[]>(Prisma.sql`
          SELECT COUNT(*)::bigint AS "total"
          FROM "KnowledgeBaseEntry" e
          INNER JOIN "KnowledgeBaseRevision" r
            ON r."tenantId" = e."tenantId"
            AND r."entryId" = e."id"
            AND r."version" = e."currentVersion"
          WHERE ${where}
        `),
        transaction.$queryRaw<SearchPageRow[]>(Prisma.sql`
          SELECT e."id", COUNT(*) OVER()::bigint AS "total"
          FROM "KnowledgeBaseEntry" e
          INNER JOIN "KnowledgeBaseRevision" r
            ON r."tenantId" = e."tenantId"
            AND r."entryId" = e."id"
            AND r."version" = e."currentVersion"
          WHERE ${where}
          ORDER BY e."updatedAt" DESC, e."id" ASC
          OFFSET ${(query.page - 1) * query.limit}
          LIMIT ${query.limit}
        `),
      ]);
      const ids = pageRows.map((row) => row.id);
      if (ids.length === 0) return { entries: [], total: Number(countRows[0]?.total ?? 0n) };
      const entries = await transaction.knowledgeBaseEntry.findMany({
        where: { tenantId, deletedAt: null, id: { in: ids } },
        select: listSelect,
      });
      const byId = new Map(entries.map((entry) => [entry.id, entry]));
      return {
        entries: ids.flatMap((id) => {
          const entry = byId.get(id);
          return entry ? [entry] : [];
        }),
        total: Number(countRows[0]?.total ?? 0n),
      };
    });
  }

  getById(
    tenantId: string,
    entryId: string,
    transaction?: KnowledgeBaseTransaction,
  ): Promise<KnowledgeEntryRecord | null> {
    return (transaction ?? this.prisma).knowledgeBaseEntry.findFirst({
      where: { id: entryId, tenantId, deletedAt: null },
      select: detailsSelect,
    });
  }

  async getCurrentRevision(tenantId: string, entryId: string) {
    const entry = await this.prisma.knowledgeBaseEntry.findFirst({
      where: { id: entryId, tenantId, deletedAt: null },
      select: { currentVersion: true },
    });
    if (!entry) return null;
    const revision = await this.prisma.knowledgeBaseRevision.findUnique({
      where: {
        tenantId_entryId_version: {
          tenantId,
          entryId,
          version: entry.currentVersion,
        },
      },
      select: currentRevisionSelect,
    });
    if (!revision) return null;
    const chunks = await this.prisma.knowledgeBaseChunk.findMany({
      where: { tenantId, revisionId: revision.id },
      orderBy: { ordinal: "asc" },
      select: { content: true, sourceLocator: true },
    });
    return { revision, chunks };
  }

  async findDuplicate(
    tenantId: string,
    sourceType: KnowledgeSourceInput["sourceType"],
    sourceChecksum: string,
  ): Promise<KnowledgeEntryRecord | null> {
    const revision = await this.prisma.knowledgeBaseRevision.findFirst({
      where: { tenantId, sourceType, sourceChecksum },
      orderBy: { createdAt: "desc" },
      select: entrySelectForDuplicate(),
    });
    return revision?.entry ?? null;
  }

  async create(
    context: KnowledgeBaseContext,
    source: KnowledgeSourceInput,
    chunks: KnowledgeChunkInput[],
    embeddingModel: string,
    now: Date,
    transactionClient?: KnowledgeBaseTransaction,
  ): Promise<KnowledgeWriteResult> {
    return this.runTransaction(transactionClient, async (transaction) => {
      await ensureActor(transaction, context);
      const lockKey = `${context.tenantId}:${source.sourceType}:${source.sourceChecksum}`;
      await transaction.$queryRaw`
        SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))
      `;
      const duplicate = await transaction.knowledgeBaseRevision.findFirst({
        where: {
          tenantId: context.tenantId,
          sourceType: source.sourceType,
          sourceChecksum: source.sourceChecksum,
        },
        orderBy: { createdAt: "desc" },
        select: entrySelectForDuplicate(),
      });
      if (duplicate) {
        if (duplicate.entry.deletedAt) {
          throw new HttpError(409, "This source is already archived.");
        }
        return { kind: "duplicate", entry: duplicate.entry };
      }

      const writeAt = await nextKnowledgeTimestamp(transaction, context.tenantId, now);
      const entry = await transaction.knowledgeBaseEntry.create({
        data: {
          tenantId: context.tenantId,
          title: source.title,
          category: source.category,
          content: source.content,
          currentVersion: 1,
          approved: false,
          updatedByMembershipId: context.membershipId,
          updatedAt: writeAt,
        },
        select: { id: true },
      });
      const revision = await transaction.knowledgeBaseRevision.create({
        data: {
          tenantId: context.tenantId,
          entryId: entry.id,
          version: 1,
          title: source.title,
          category: source.category,
          content: source.content,
          sourceType: source.sourceType,
          sourceUrl: source.sourceUrl ?? null,
          sourceChecksum: source.sourceChecksum,
          embeddingModel,
          approvalStatus: "draft",
          createdByMembershipId: context.membershipId,
        },
        select: { id: true },
      });
      await writeChunks(transaction, context.tenantId, revision.id, chunks);
      await transaction.auditLog.create({
        data: auditData({
          context,
          entryId: entry.id,
          event: "knowledge.source.created",
          beforeMetadata: {},
          afterMetadata: {
            version: 1,
            sourceType: source.sourceType,
            category: source.category,
          },
          now: writeAt,
        }),
      });
      const result = await readEntry(transaction, context.tenantId, entry.id);
      if (!result) throw new Error("Created knowledge source could not be reloaded.");
      return { kind: "created", entry: result };
    });
  }

  async createRevision(
    context: KnowledgeBaseContext,
    entryId: string,
    source: KnowledgeSourceInput,
    chunks: KnowledgeChunkInput[],
    embeddingModel: string,
    now: Date,
    expectedVersion?: number,
    transactionClient?: KnowledgeBaseTransaction,
  ): Promise<KnowledgeWriteResult> {
    return this.runTransaction(transactionClient, async (transaction) => {
      await ensureActor(transaction, context);
      if (!(await lockEntry(transaction, context.tenantId, entryId))) {
        return { kind: "notFound" };
      }
      const entry = await transaction.knowledgeBaseEntry.findFirst({
        where: { id: entryId, tenantId: context.tenantId, deletedAt: null },
        select: { currentVersion: true, title: true, category: true, content: true },
      });
      if (!entry) return { kind: "notFound" };
      const currentVersion = entry.currentVersion;
      if (expectedVersion !== undefined && currentVersion !== expectedVersion) {
        return { kind: "conflict" };
      }
      const current = await transaction.knowledgeBaseRevision.findUnique({
        where: {
          tenantId_entryId_version: {
            tenantId: context.tenantId,
            entryId,
            version: currentVersion,
          },
        },
      });
      if (
        current &&
        current.title === source.title &&
        current.category === source.category &&
        current.content === source.content &&
        current.sourceType === source.sourceType &&
        current.sourceUrl === (source.sourceUrl ?? null) &&
        current.sourceChecksum === source.sourceChecksum
      ) {
        const unchanged = await readEntry(transaction, context.tenantId, entryId);
        if (!unchanged) return { kind: "notFound" };
        return { kind: "unchanged", entry: unchanged };
      }

      const nextVersion = currentVersion + 1;
      const writeAt = await nextKnowledgeTimestamp(transaction, context.tenantId, now);
      await transaction.knowledgeBaseRevision.create({
        data: {
          tenantId: context.tenantId,
          entryId,
          version: nextVersion,
          title: source.title,
          category: source.category,
          content: source.content,
          sourceType: source.sourceType,
          sourceUrl: source.sourceUrl ?? null,
          sourceChecksum: source.sourceChecksum,
          embeddingModel,
          approvalStatus: "draft",
          createdByMembershipId: context.membershipId,
        },
      });
      const updatedEntry = await transaction.knowledgeBaseEntry.updateMany({
        where: { id: entryId, tenantId: context.tenantId, deletedAt: null },
        data: {
          title: source.title,
          category: source.category,
          content: source.content,
          currentVersion: nextVersion,
          approved: false,
          approvedByMembershipId: null,
          approvedAt: null,
          updatedByMembershipId: context.membershipId,
          updatedAt: writeAt,
        },
      });
      if (updatedEntry.count !== 1) {
        throw new HttpError(409, "Knowledge source changed during this update.");
      }
      const revision = await transaction.knowledgeBaseRevision.findUniqueOrThrow({
        where: {
          tenantId_entryId_version: {
            tenantId: context.tenantId,
            entryId,
            version: nextVersion,
          },
        },
        select: { id: true },
      });
      await writeChunks(transaction, context.tenantId, revision.id, chunks);
      await transaction.auditLog.create({
        data: auditData({
          context,
          entryId,
          event: "knowledge.source.revised",
          beforeMetadata: { version: currentVersion },
          afterMetadata: {
            version: nextVersion,
            sourceType: source.sourceType,
            category: source.category,
          },
          now: writeAt,
        }),
      });
      const result = await readEntry(transaction, context.tenantId, entryId);
      if (!result) throw new Error("Revised knowledge source could not be reloaded.");
      return { kind: "updated", entry: result };
    });
  }

  async reindex(
    context: KnowledgeBaseContext,
    entryId: string,
    expectedVersion: number,
    chunks: KnowledgeChunkInput[],
    embeddingModel: string,
    now: Date,
    transactionClient?: KnowledgeBaseTransaction,
  ): Promise<KnowledgeWriteResult> {
    return this.runTransaction(transactionClient, async (transaction) => {
      await ensureActor(transaction, context);
      if (!(await lockEntry(transaction, context.tenantId, entryId))) {
        return { kind: "notFound" };
      }
      const entry = await transaction.knowledgeBaseEntry.findFirst({
        where: { id: entryId, tenantId: context.tenantId, deletedAt: null },
        select: { currentVersion: true },
      });
      if (!entry) return { kind: "notFound" };
      if (entry.currentVersion !== expectedVersion) {
        return { kind: "invalidTransition", status: "draft" };
      }
      const revision = await transaction.knowledgeBaseRevision.findUnique({
        where: {
          tenantId_entryId_version: {
            tenantId: context.tenantId,
            entryId,
            version: expectedVersion,
          },
        },
        select: { id: true, embeddingModel: true },
      });
      if (!revision) return { kind: "notFound" };
      await transaction.knowledgeBaseChunk.deleteMany({
        where: { tenantId: context.tenantId, revisionId: revision.id },
      });
      await writeChunks(transaction, context.tenantId, revision.id, chunks);
      await transaction.knowledgeBaseRevision.update({
        where: {
          tenantId_entryId_version: {
            tenantId: context.tenantId,
            entryId,
            version: expectedVersion,
          },
        },
        data: { embeddingModel },
      });
      await transaction.auditLog.create({
        data: auditData({
          context,
          entryId,
          event: "knowledge.source.reindexed",
          beforeMetadata: { embeddingModel: revision.embeddingModel },
          afterMetadata: { version: expectedVersion, embeddingModel },
          now,
        }),
      });
      const result = await readEntry(transaction, context.tenantId, entryId);
      if (!result) return { kind: "notFound" };
      return { kind: "updated", entry: result };
    });
  }

  async transitionApproval(
    context: KnowledgeBaseContext,
    entryId: string,
    action: "submit" | "approve" | "reject",
    now: Date,
    expectedVersion?: number,
    transactionClient?: KnowledgeBaseTransaction,
  ): Promise<KnowledgeWriteResult> {
    return this.runTransaction(transactionClient, async (transaction) => {
      await ensureActor(transaction, context);
      if (!(await lockEntry(transaction, context.tenantId, entryId))) {
        return { kind: "notFound" };
      }
      const entry = await transaction.knowledgeBaseEntry.findFirst({
        where: { id: entryId, tenantId: context.tenantId, deletedAt: null },
        select: { currentVersion: true, approved: true },
      });
      if (!entry) return { kind: "notFound" };
      if (expectedVersion !== undefined && entry.currentVersion !== expectedVersion) {
        return { kind: "conflict" };
      }
      const current = await transaction.knowledgeBaseRevision.findUnique({
        where: {
          tenantId_entryId_version: {
            tenantId: context.tenantId,
            entryId,
            version: entry.currentVersion,
          },
        },
      });
      if (!current) return { kind: "notFound" };

      let nextStatus: KnowledgeApprovalStatus;
      if (action === "submit") {
        if (current.approvalStatus === "pending") {
          const unchanged = await readEntry(transaction, context.tenantId, entryId);
          if (!unchanged) return { kind: "notFound" };
          return { kind: "unchanged", entry: unchanged };
        }
        if (!["draft", "rejected"].includes(current.approvalStatus)) {
          return { kind: "invalidTransition", status: current.approvalStatus };
        }
        nextStatus = "pending";
      } else {
        if (current.approvalStatus !== "pending") {
          return { kind: "invalidTransition", status: current.approvalStatus };
        }
        if (action === "approve") {
          const vectorRows = await transaction.$queryRaw<VectorCounts[]>`
            SELECT COUNT(*)::bigint AS "total",
                   COUNT(*) FILTER (WHERE "embedding" IS NOT NULL)::bigint AS "embedded"
            FROM "KnowledgeBaseChunk"
            WHERE "tenantId" = ${context.tenantId}::uuid
              AND "revisionId" = ${current.id}::uuid
          `;
          const counts = vectorRows[0];
          if (
            !counts ||
            counts.total === 0n ||
            counts.total !== counts.embedded ||
            !current.embeddingModel
          ) {
            return { kind: "invalidTransition", status: current.approvalStatus };
          }
          nextStatus = "approved";
        } else {
          nextStatus = "rejected";
        }
      }

      const writeAt = await nextKnowledgeTimestamp(transaction, context.tenantId, now);
      const updatedEntry = await transaction.knowledgeBaseEntry.updateMany({
        where: {
          id: entryId,
          tenantId: context.tenantId,
          deletedAt: null,
          currentVersion: entry.currentVersion,
        },
        data: {
          approved: nextStatus === "approved",
          approvedByMembershipId: nextStatus === "approved" ? context.membershipId : null,
          approvedAt: nextStatus === "approved" ? writeAt : null,
          updatedByMembershipId: context.membershipId,
          updatedAt: writeAt,
        },
      });
      if (updatedEntry.count !== 1) {
        throw new HttpError(409, "Knowledge source changed during this update.");
      }
      await transaction.knowledgeBaseRevision.update({
        where: { tenantId_entryId_version: {
          tenantId: context.tenantId,
          entryId,
          version: entry.currentVersion,
        } },
        data: {
          approvalStatus: nextStatus,
          approvedByMembershipId: nextStatus === "approved" ? context.membershipId : null,
          approvedAt: nextStatus === "approved" ? writeAt : null,
        },
      });
      await transaction.auditLog.create({
        data: auditData({
          context,
          entryId,
          event: `knowledge.approval.${action === "submit" ? "submitted" : action === "approve" ? "approved" : "rejected"}`,
          beforeMetadata: {
            approvalStatus: current.approvalStatus,
            version: current.version,
            approved: entry.approved,
          },
          afterMetadata: {
            approvalStatus: nextStatus,
            version: current.version,
            approved: nextStatus === "approved",
          },
          now: writeAt,
        }),
      });
      const result = await readEntry(transaction, context.tenantId, entryId);
      if (!result) throw new Error("Knowledge approval transition could not be reloaded.");
      return { kind: "updated", entry: result };
    });
  }

  async archive(
    context: KnowledgeBaseContext,
    entryId: string,
    now: Date,
    expectedVersion?: number,
    transactionClient?: KnowledgeBaseTransaction,
  ): Promise<KnowledgeWriteResult> {
    return this.runTransaction(transactionClient, async (transaction) => {
      await ensureActor(transaction, context);
      if (!(await lockEntry(transaction, context.tenantId, entryId))) {
        return { kind: "notFound" };
      }
      const writeAt = await nextKnowledgeTimestamp(transaction, context.tenantId, now);
      const updated = await transaction.knowledgeBaseEntry.updateMany({
        where: {
          id: entryId,
          tenantId: context.tenantId,
          deletedAt: null,
          ...(expectedVersion === undefined ? {} : { currentVersion: expectedVersion }),
        },
        data: {
          deletedAt: writeAt,
          approved: false,
          approvedByMembershipId: null,
          approvedAt: null,
          updatedByMembershipId: context.membershipId,
          updatedAt: writeAt,
        },
      });
      if (updated.count !== 1) {
        const current = await transaction.knowledgeBaseEntry.findFirst({
          where: { id: entryId, tenantId: context.tenantId, deletedAt: null },
          select: { id: true },
        });
        return current ? { kind: "conflict" } : { kind: "notFound" };
      }
      await transaction.auditLog.create({
        data: auditData({
          context,
          entryId,
          event: "knowledge.source.archived",
          beforeMetadata: {},
          afterMetadata: { archivedAt: writeAt.toISOString() },
          now: writeAt,
        }),
      });
      const entry = await transaction.knowledgeBaseEntry.findFirst({
        where: { id: entryId, tenantId: context.tenantId },
        select: detailsSelect,
      });
      if (!entry) throw new Error("Archived knowledge source could not be reloaded.");
      return { kind: "updated", entry };
    });
  }

  async retrieve(
    tenantId: string,
    embedding: number[],
    query: string,
    limit: number,
    minimumSimilarity: number,
  ): Promise<KnowledgeSearchResult[]> {
    const vector = vectorLiteral(embedding);
    const candidateLimit = Math.max(20, limit * 4);
    return this.prisma.$queryRaw<KnowledgeSearchResult[]>`
      WITH eligible AS (
        SELECT
          c."id" AS "chunkId",
          r."entryId",
          r."id" AS "revisionId",
          r."version",
          r."title",
          r."category"::text AS "category",
          r."sourceType"::text AS "sourceType",
          r."sourceUrl",
          c."sourceLocator",
          c."content",
          c."embedding"
        FROM "KnowledgeBaseChunk" c
        INNER JOIN "KnowledgeBaseRevision" r
          ON r."tenantId" = c."tenantId"
          AND r."id" = c."revisionId"
        INNER JOIN "KnowledgeBaseEntry" e
          ON e."tenantId" = r."tenantId"
          AND e."id" = r."entryId"
          AND e."currentVersion" = r."version"
        WHERE c."tenantId" = ${tenantId}::uuid
          AND r."approvalStatus" = 'approved'
          AND e."approved" = true
          AND e."deletedAt" IS NULL
      ),
      semantic AS (
        SELECT
          "chunkId",
          (1 - ("embedding" <=> ${vector}::vector))::double precision AS "semanticScore"
        FROM eligible
        WHERE "embedding" IS NOT NULL
        ORDER BY "embedding" <=> ${vector}::vector, "chunkId"
        LIMIT ${candidateLimit}
      ),
      lexical AS (
        SELECT
          "chunkId",
          ts_rank_cd(
            to_tsvector('english', "content"),
            plainto_tsquery('english', ${query})
          )::double precision AS "lexicalScore"
        FROM eligible
        WHERE to_tsvector('english', "content")
          @@ plainto_tsquery('english', ${query})
        ORDER BY "lexicalScore" DESC, "chunkId"
        LIMIT ${candidateLimit}
      )
      SELECT
        eligible."chunkId",
        eligible."entryId",
        eligible."revisionId",
        eligible."version",
        eligible."title",
        eligible."category",
        eligible."sourceType",
        eligible."sourceUrl",
        eligible."sourceLocator",
        eligible."content",
        (
          COALESCE(semantic."semanticScore", 0) * 0.75
          + COALESCE(lexical."lexicalScore" / (1 + lexical."lexicalScore"), 0) * 0.25
        )::double precision AS "score"
      FROM eligible
      LEFT JOIN semantic ON semantic."chunkId" = eligible."chunkId"
      LEFT JOIN lexical ON lexical."chunkId" = eligible."chunkId"
      WHERE COALESCE(semantic."semanticScore", 0) >= ${minimumSimilarity}
         OR COALESCE(lexical."lexicalScore", 0) > 0
      ORDER BY "score" DESC, eligible."chunkId" ASC
      LIMIT ${limit}
    `;
  }

  private runTransaction<T>(
    transaction: KnowledgeBaseTransaction | undefined,
    operation: (transaction: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return transaction
      ? operation(transaction)
      : this.prisma.$transaction(operation);
  }
}
