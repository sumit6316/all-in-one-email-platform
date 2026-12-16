import { Prisma, type PrismaClient } from "../../generated/prisma/client.ts";
import type {
  LeadCreateData,
  LeadImportCounts,
  LeadImportRowStatus,
  LeadImportSourceType,
  LeadListQuery,
  LeadRecord,
  LeadStatus,
  LeadUpdateData,
} from "./lead.types.ts";

export type LeadCreateResult =
  | { kind: "saved"; lead: LeadRecord }
  | { kind: "duplicate"; status: LeadStatus }
  | { kind: "conflict" };

export type LeadUpdateResult = LeadCreateResult | { kind: "notFound" };

export interface LeadImportBatch {
  id: string;
  tenantId: string;
  totalRows: number;
}

export interface ImportLeadInput {
  tenantId: string;
  importId: string;
  rowNumber: number;
  rawEmail: string | null;
  normalizedEmail: string | null;
  data: LeadCreateData;
}

export interface PersistImportRowInput {
  tenantId: string;
  importId: string;
  rowNumber: number;
  rawEmail: string | null;
  normalizedEmail: string | null;
  status: LeadImportRowStatus;
  reason: string | null;
  leadId: string | null;
}

export type ImportedLeadResult =
  | { status: "imported"; lead: LeadRecord }
  | { status: "skipped"; reason: string; leadId: string | null };

export interface LeadRepository {
  list(
    tenantId: string,
    query: LeadListQuery,
  ): Promise<{ leads: LeadRecord[]; total: number }>;
  getById(tenantId: string, leadId: string): Promise<LeadRecord | null>;
  create(tenantId: string, input: LeadCreateData): Promise<LeadCreateResult>;
  update(
    tenantId: string,
    leadId: string,
    input: LeadUpdateData,
  ): Promise<LeadUpdateResult>;
  softDelete(tenantId: string, leadId: string, deletedAt: Date): Promise<boolean>;
  createImport(
    tenantId: string,
    importedByUserId: string,
    sourceType: LeadImportSourceType,
    totalRows: number,
  ): Promise<LeadImportBatch>;
  persistImportRow(input: PersistImportRowInput): Promise<void>;
  importLeadRow(input: ImportLeadInput): Promise<ImportedLeadResult>;
  finishImport(
    tenantId: string,
    importId: string,
    status: "completed" | "failed",
    counts: LeadImportCounts,
    completedAt: Date,
  ): Promise<void>;
}

function isPrismaErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === code
  );
}

function isRetryableWriteError(error: unknown): boolean {
  return isPrismaErrorCode(error, "P2002") || isPrismaErrorCode(error, "P2034");
}

function createData(tenantId: string, input: LeadCreateData) {
  return {
    tenantId,
    name: input.name,
    emailNormalized: input.email,
    company: input.company,
    role: input.role ?? null,
    status: input.status,
    source: input.source ?? null,
    lastActivityAt: new Date(),
  };
}

function updateData(input: LeadUpdateData): Prisma.LeadUncheckedUpdateInput {
  const data: Prisma.LeadUncheckedUpdateInput = {};
  if (input.name !== undefined) data.name = input.name;
  if (input.email !== undefined) data.emailNormalized = input.email;
  if (input.company !== undefined) data.company = input.company;
  if (input.role !== undefined) data.role = input.role;
  if (input.status !== undefined) data.status = input.status;
  if (input.source !== undefined) data.source = input.source;
  return data;
}

export class PrismaLeadRepository implements LeadRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async list(
    tenantId: string,
    query: LeadListQuery,
  ): Promise<{ leads: LeadRecord[]; total: number }> {
    const where: Prisma.LeadWhereInput = {
      tenantId,
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.source ? { source: query.source } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: "insensitive" } },
              {
                emailNormalized: {
                  contains: query.search.toLowerCase(),
                  mode: "insensitive",
                },
              },
              { company: { contains: query.search, mode: "insensitive" } },
              { role: { contains: query.search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const orderBy: Prisma.LeadOrderByWithRelationInput =
      query.sortBy === "email"
        ? { emailNormalized: query.sortOrder }
        : { [query.sortBy]: query.sortOrder };
    const [leads, total] = await this.prisma.$transaction([
      this.prisma.lead.findMany({
        where,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        orderBy: [orderBy, { id: "asc" }],
      }),
      this.prisma.lead.count({ where }),
    ]);

    return { leads, total };
  }

  async getById(tenantId: string, leadId: string): Promise<LeadRecord | null> {
    return this.prisma.lead.findFirst({
      where: { id: leadId, tenantId, deletedAt: null },
    });
  }

  async create(tenantId: string, input: LeadCreateData): Promise<LeadCreateResult> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await this.prisma.$transaction(
          async (transaction) => {
            const existing = await transaction.lead.findFirst({
              where: {
                tenantId,
                emailNormalized: { equals: input.email, mode: "insensitive" },
                deletedAt: null,
              },
              select: { status: true },
            });
            if (existing) {
              return { kind: "duplicate", status: existing.status };
            }

            const lead = await transaction.lead.create({
              data: createData(tenantId, input),
            });
            return { kind: "saved", lead };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        if (!isRetryableWriteError(error)) throw error;
        if (attempt === 1 && isPrismaErrorCode(error, "P2034")) {
          return { kind: "conflict" };
        }
        if (attempt === 1) throw error;
      }
    }

    return { kind: "conflict" };
  }

  async update(
    tenantId: string,
    leadId: string,
    input: LeadUpdateData,
  ): Promise<LeadUpdateResult> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await this.prisma.$transaction(
          async (transaction) => {
            const current = await transaction.lead.findFirst({
              where: { id: leadId, tenantId, deletedAt: null },
              select: { id: true },
            });
            if (!current) return { kind: "notFound" };

            if (input.email !== undefined) {
              const duplicate = await transaction.lead.findFirst({
                where: {
                  tenantId,
                  emailNormalized: {
                    equals: input.email,
                    mode: "insensitive",
                  },
                  deletedAt: null,
                  id: { not: leadId },
                },
                select: { status: true },
              });
              if (duplicate) {
                return { kind: "duplicate", status: duplicate.status };
              }
            }

            const updated = await transaction.lead.updateMany({
              where: { id: leadId, tenantId, deletedAt: null },
              data: updateData(input),
            });
            if (updated.count !== 1) return { kind: "notFound" };

            const lead = await transaction.lead.findFirstOrThrow({
              where: { id: leadId, tenantId, deletedAt: null },
            });
            return { kind: "saved", lead };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        if (!isRetryableWriteError(error)) throw error;
        if (attempt === 1 && isPrismaErrorCode(error, "P2034")) {
          return { kind: "conflict" };
        }
        if (attempt === 1) throw error;
      }
    }

    return { kind: "conflict" };
  }

  async softDelete(tenantId: string, leadId: string, deletedAt: Date): Promise<boolean> {
    const result = await this.prisma.lead.updateMany({
      where: { id: leadId, tenantId, deletedAt: null },
      data: { deletedAt },
    });
    return result.count === 1;
  }

  async createImport(
    tenantId: string,
    importedByUserId: string,
    sourceType: LeadImportSourceType,
    totalRows: number,
  ): Promise<LeadImportBatch> {
    const leadImport = await this.prisma.leadImport.create({
      data: {
        tenantId,
        importedByUserId,
        sourceType,
        sourceName: sourceType === "csv" ? "CSV import" : "JSON import",
        status: "processing",
        totalRows,
      },
      select: {
        id: true,
        tenantId: true,
        totalRows: true,
      },
    });
    return leadImport;
  }

  async persistImportRow(input: PersistImportRowInput): Promise<void> {
    await this.prisma.leadImportRow.create({
      data: {
        tenantId: input.tenantId,
        leadImportId: input.importId,
        rowNumber: input.rowNumber,
        rawEmail: input.rawEmail,
        normalizedEmail: input.normalizedEmail,
        status: input.status,
        reason: input.reason,
        leadId: input.leadId,
      },
    });
  }

  async importLeadRow(input: ImportLeadInput): Promise<ImportedLeadResult> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await this.prisma.$transaction(
          async (transaction) => {
            const existing = await transaction.lead.findFirst({
              where: {
                tenantId: input.tenantId,
                emailNormalized: {
                  equals: input.data.email,
                  mode: "insensitive",
                },
                deletedAt: null,
              },
            });
            if (existing) {
              const reason =
                existing.status === "unsubscribed" || existing.status === "bounced"
                  ? `Suppressed lead (${existing.status}) cannot be reactivated by import.`
                  : "Lead already exists.";
              await transaction.leadImportRow.create({
                data: {
                  tenantId: input.tenantId,
                  leadImportId: input.importId,
                  rowNumber: input.rowNumber,
                  rawEmail: input.rawEmail,
                  normalizedEmail: input.normalizedEmail,
                  status: "skipped",
                  reason,
                  leadId: existing.id,
                },
              });
              return { status: "skipped", reason, leadId: existing.id };
            }

            const lead = await transaction.lead.create({
              data: createData(input.tenantId, input.data),
            });
            await transaction.leadImportRow.create({
              data: {
                tenantId: input.tenantId,
                leadImportId: input.importId,
                rowNumber: input.rowNumber,
                rawEmail: input.rawEmail,
                normalizedEmail: input.normalizedEmail,
                status: "imported",
                leadId: lead.id,
              },
            });
            return { status: "imported", lead };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        if (!isRetryableWriteError(error)) throw error;
        if (attempt === 1 && isPrismaErrorCode(error, "P2034")) {
          throw new Error("Import row conflicted with another database update.");
        }
        if (attempt === 1) throw error;
      }
    }

    throw new Error("Import row retry exhausted unexpectedly.");
  }

  async finishImport(
    tenantId: string,
    importId: string,
    status: "completed" | "failed",
    counts: LeadImportCounts,
    completedAt: Date,
  ): Promise<void> {
    const result = await this.prisma.leadImport.updateMany({
      where: { id: importId, tenantId, status: "processing" },
      data: {
        status,
        importedRows: counts.imported,
        skippedRows: counts.skipped,
        invalidRows: counts.invalid,
        completedAt,
      },
    });
    if (result.count !== 1) {
      throw new Error("Lead import batch could not be finalized.");
    }
  }
}
