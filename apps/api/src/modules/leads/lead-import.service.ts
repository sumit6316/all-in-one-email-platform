import type {
  LeadImportCounts,
  LeadImportSourceType,
  LeadImportSummary,
  LeadImportSummaryRow,
} from "./lead.types.ts";
import type { LeadRepository } from "./lead.repository.ts";
import { toLeadDto } from "./lead.service.ts";
import { importLeadRowSchema } from "./lead.validation.ts";

function getRawEmail(value: unknown): string | null {
  if (
    typeof value !== "object" ||
    value === null ||
    !("email" in value) ||
    typeof value.email !== "string"
  ) {
    return null;
  }
  return value.email;
}

function getNormalizedEmail(rawEmail: string | null): string | null {
  if (rawEmail === null) return null;
  const parsed = importLeadRowSchema.shape.email.safeParse(rawEmail);
  return parsed.success ? parsed.data : null;
}

function getInvalidReason(error: { issues: Array<{ message: string }> }): string {
  return error.issues[0]?.message ?? "Invalid lead row.";
}

export class LeadImportService {
  private readonly repository: LeadRepository;

  constructor(repository: LeadRepository) {
    this.repository = repository;
  }

  async importRows(
    tenantId: string,
    importedByUserId: string,
    sourceType: LeadImportSourceType,
    rows: unknown[],
  ): Promise<LeadImportSummary> {
    const batch = await this.repository.createImport(
      tenantId,
      importedByUserId,
      sourceType,
      rows.length,
    );
    const counts: LeadImportCounts = { imported: 0, skipped: 0, invalid: 0 };
    const results: LeadImportSummaryRow[] = [];
    const seenEmails = new Map<string, string | null>();

    try {
      for (const [index, rawRow] of rows.entries()) {
        const rowNumber = index + 1;
        const rawEmail = getRawEmail(rawRow);
        const normalizedEmail = getNormalizedEmail(rawEmail);
        const persistedRawEmail = rawEmail?.slice(0, 320) ?? null;
        const parsed = importLeadRowSchema.safeParse(rawRow);

        if (!parsed.success) {
          const reason = getInvalidReason(parsed.error);
          await this.repository.persistImportRow({
            tenantId,
            importId: batch.id,
            rowNumber,
            rawEmail: persistedRawEmail,
            normalizedEmail,
            status: "invalid",
            reason: reason.slice(0, 500),
            leadId: null,
          });
          counts.invalid += 1;
          results.push({
            row: rowNumber,
            email: normalizedEmail ?? persistedRawEmail ?? "",
            status: "invalid",
            reason,
          });
          continue;
        }

        const leadInput = {
          ...parsed.data,
          source:
            parsed.data.source ??
            (sourceType === "csv" ? "CSV import" : "JSON import"),
        };
        const priorLeadId = seenEmails.get(leadInput.email);
        if (seenEmails.has(leadInput.email)) {
          const reason = "Duplicate email in import file.";
          await this.repository.persistImportRow({
            tenantId,
            importId: batch.id,
            rowNumber,
            rawEmail: persistedRawEmail,
            normalizedEmail: leadInput.email,
            status: "skipped",
            reason,
            leadId: priorLeadId ?? null,
          });
          counts.skipped += 1;
          results.push({
            row: rowNumber,
            email: leadInput.email,
            status: "skipped",
            reason,
          });
          continue;
        }

        const outcome = await this.repository.importLeadRow({
          tenantId,
          importId: batch.id,
          rowNumber,
          rawEmail: persistedRawEmail,
          normalizedEmail: leadInput.email,
          data: leadInput,
        });
        seenEmails.set(
          leadInput.email,
          outcome.status === "imported" ? outcome.lead.id : outcome.leadId,
        );
        if (outcome.status === "imported") {
          counts.imported += 1;
          results.push({
            row: rowNumber,
            email: leadInput.email,
            status: "imported",
            lead: toLeadDto(outcome.lead),
          });
        } else {
          counts.skipped += 1;
          results.push({
            row: rowNumber,
            email: leadInput.email,
            status: "skipped",
            reason: outcome.reason,
          });
        }
      }
    } catch (error) {
      await this.repository.finishImport(
        tenantId,
        batch.id,
        "failed",
        counts,
        new Date(),
      );
      throw error;
    }

    await this.repository.finishImport(
      tenantId,
      batch.id,
      "completed",
      counts,
      new Date(),
    );

    return {
      ...counts,
      total: rows.length,
      results,
    };
  }
}
