export type LeadStatus =
  | "new"
  | "contacted"
  | "replied"
  | "interested"
  | "unsubscribed"
  | "bounced";

export type LeadImportSourceType = "csv" | "json";
export type LeadImportRowStatus = "imported" | "skipped" | "invalid";

export interface LeadDto {
  id: string;
  name: string;
  email: string;
  company: string;
  role?: string;
  status: LeadStatus;
  lastActivityAt: string;
  source?: string;
}

export interface LeadRecord {
  id: string;
  tenantId: string;
  name: string;
  emailNormalized: string;
  company: string;
  role: string | null;
  status: LeadStatus;
  source: string | null;
  lastActivityAt: Date;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface LeadCreateData {
  name: string;
  email: string;
  company: string;
  role?: string | null;
  status: LeadStatus;
  source?: string | null;
}

export type LeadUpdateData = Partial<LeadCreateData>;

export interface LeadListQuery {
  page: number;
  limit: number;
  search?: string;
  status?: LeadStatus;
  source?: string;
  sortBy: "lastActivityAt" | "name" | "company" | "email" | "status";
  sortOrder: "asc" | "desc";
}

export interface LeadImportSummaryRow {
  row: number;
  email: string;
  status: LeadImportRowStatus;
  reason?: string;
  lead?: LeadDto;
}

export interface LeadImportSummary {
  imported: number;
  skipped: number;
  invalid: number;
  total: number;
  results: LeadImportSummaryRow[];
}

export interface LeadImportCounts {
  imported: number;
  skipped: number;
  invalid: number;
}
