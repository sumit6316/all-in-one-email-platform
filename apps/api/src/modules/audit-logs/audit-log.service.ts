import { HttpError } from "../../errors/http-error.ts";
import type {
  AuditLogDto,
  AuditLogQuery,
  AuditOutcomeFilter,
  AuditLogRepository,
} from "./audit-log.types.ts";
import {
  auditLogQuerySchema,
  encodeAuditLogCursor,
  parseAuditLogCursor,
} from "./audit-log.validation.ts";

const MAX_RANGE_MS = 90 * 24 * 60 * 60 * 1000;
const OUTCOME_LABELS: Record<AuditOutcomeFilter, AuditLogDto["outcome"]> = {
  Sent: "Sent",
  Held_for_approval: "Held for Approval",
  Blocked: "Blocked",
  Taken_Over: "Taken Over",
  Dismissed: "Dismissed",
  Updated: "Updated",
  Failed: "Failed",
  Cancelled: "Cancelled",
};

function redact(value: string): string {
  return value
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[redacted]")
    .replace(/\b(?:Bearer\s+)?[A-Za-z0-9_-]{32,}\.[A-Za-z0-9_-]{16,}\b/g, "[redacted]")
    .slice(0, 150);
}

export class AuditLogService {
  private readonly repository: AuditLogRepository;
  private readonly clock: () => Date;

  constructor(repository: AuditLogRepository, clock: () => Date = () => new Date()) {
    this.repository = repository;
    this.clock = clock;
  }

  async list(tenantId: string, input: unknown): Promise<{
    logs: AuditLogDto[];
    pagination: { limit: number; nextCursor: string | null };
  }> {
    const parsed = auditLogQuerySchema.safeParse(input);
    if (!parsed.success) throw new HttpError(400, "Invalid audit log query.");

    const now = this.clock();
    const query: AuditLogQuery = {
      ...parsed.data,
      from: parsed.data.from ? new Date(parsed.data.from) : undefined,
      to: parsed.data.to ? new Date(parsed.data.to) : undefined,
    };
    const range = {
      from: query.from ?? new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000),
      to: query.to ?? now,
    };
    if (range.from >= range.to || range.to.getTime() - range.from.getTime() > MAX_RANGE_MS) {
      throw new HttpError(400, "The date range must be positive and cannot exceed 90 days.");
    }
    const cursor = parseAuditLogCursor(query.cursor);
    if (query.cursor && !cursor) throw new HttpError(400, "Invalid audit log cursor.");

    const result = await this.repository.list(tenantId, query, range, cursor);
    const last = result.logs[result.logs.length - 1];
    return {
      logs: result.logs.map((row) => ({
        id: row.id,
        timestamp: row.timestamp.toISOString(),
        event: redact(row.event),
        ...(row.classification ? { classification: redact(row.classification) } : {}),
        ...(row.confidence === null ? {} : { confidence: row.confidence }),
        ...(row.ruleApplied ? { ruleApplied: redact(row.ruleApplied) } : {}),
        outcome: OUTCOME_LABELS[row.outcome],
        source: row.source,
      })),
      pagination: {
        limit: query.limit,
        nextCursor: result.hasMore && last
          ? encodeAuditLogCursor(last.timestamp, last.id)
          : null,
      },
    };
  }
}
