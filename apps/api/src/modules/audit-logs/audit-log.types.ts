export type AuditOutcomeFilter =
  | "Sent"
  | "Held_for_approval"
  | "Blocked"
  | "Taken_Over"
  | "Dismissed"
  | "Updated"
  | "Failed"
  | "Cancelled";

export interface AuditLogQuery {
  from?: Date;
  to?: Date;
  event?: string;
  outcome?: AuditOutcomeFilter;
  cursor?: string;
  limit: number;
}

export interface AuditLogCursor {
  timestamp: Date;
  id: string;
}

export interface AuditLogRecord {
  id: string;
  timestamp: Date;
  event: string;
  classification: string | null;
  confidence: number | null;
  ruleApplied: string | null;
  outcome: AuditOutcomeFilter;
  source: "mock" | "backend" | "user" | "provider" | "worker";
}

export interface AuditLogRepository {
  list(
    tenantId: string,
    query: AuditLogQuery,
    range: { from: Date; to: Date },
    cursor: AuditLogCursor | null,
  ): Promise<{ logs: AuditLogRecord[]; hasMore: boolean }>;
}

export interface AuditLogDto {
  id: string;
  timestamp: string;
  event: string;
  classification?: string;
  confidence?: number;
  ruleApplied?: string;
  outcome:
    | "Sent"
    | "Held for Approval"
    | "Blocked"
    | "Taken Over"
    | "Dismissed"
    | "Updated"
    | "Failed"
    | "Cancelled";
  source: "mock" | "backend" | "user" | "provider" | "worker";
}
