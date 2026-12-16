import { parse as parseCsv } from "csv-parse/sync";
import { z } from "zod";
import type { LeadStatus } from "./lead.types.ts";

export const MAX_IMPORT_ROWS = 1000;

const leadStatusSchema = z.enum([
  "new",
  "contacted",
  "replied",
  "interested",
  "unsubscribed",
  "bounced",
]);

const emailSchema = z
  .string()
  .trim()
  .email()
  .max(320)
  .transform((email) => email.toLowerCase());

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((value) => (value === "" ? null : value));

export const createLeadSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    email: emailSchema,
    company: z.string().trim().min(1).max(200),
    role: optionalText(150),
    status: leadStatusSchema.default("new"),
    source: optionalText(100),
  })
  .strict();

export const updateLeadSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    email: emailSchema.optional(),
    company: z.string().trim().min(1).max(200).optional(),
    role: optionalText(150),
    status: leadStatusSchema.optional(),
    source: optionalText(100),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "At least one field is required.");

export const leadListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(1_000_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(100),
    q: z.string().trim().max(200).optional(),
    status: leadStatusSchema.optional(),
    source: z.string().trim().max(100).optional(),
    sortBy: z
      .enum(["lastActivityAt", "name", "company", "email", "status"])
      .default("lastActivityAt"),
    sortOrder: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict()
  .transform(({ q, ...query }) => ({
    ...query,
    ...(q ? { search: q } : {}),
  }));

export const leadImportRequestSchema = z
  .object({
    leads: z.array(z.unknown()).min(1).max(MAX_IMPORT_ROWS),
  })
  .strict();

export const importLeadRowSchema = createLeadSchema;

export type CreateLeadInput = z.infer<typeof createLeadSchema>;
export type UpdateLeadInput = z.infer<typeof updateLeadSchema>;
export type LeadListQuery = z.infer<typeof leadListQuerySchema>;

export function parseLeadStatus(value: string): LeadStatus | undefined {
  const parsed = leadStatusSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

export function parseCsvLeads(text: string): Record<string, string>[] {
  let records: string[][];
  try {
    records = parseCsv(text, {
      bom: true,
      skip_empty_lines: true,
      trim: true,
      max_record_size: 64 * 1024,
    });
  } catch {
    throw new Error("CSV content is malformed.");
  }

  if (records.length === 0) {
    throw new Error("CSV content must include a header and at least one row.");
  }
  if (records.length - 1 > MAX_IMPORT_ROWS) {
    throw new Error(`CSV imports are limited to ${MAX_IMPORT_ROWS} rows.`);
  }

  const allowedHeaders = ["name", "email", "company", "role", "status", "source"];
  const firstRow = records[0];
  if (!firstRow) {
    throw new Error("CSV content is malformed.");
  }
  const normalizedHeader = firstRow.map((value) => value.trim().toLowerCase());
  const hasHeader = normalizedHeader.some((value) => allowedHeaders.includes(value));
  const headers = hasHeader
    ? normalizedHeader
    : ["name", "email", "company", "role", "status", "source"];

  if (new Set(headers).size !== headers.length) {
    throw new Error("CSV header names must be unique.");
  }
  if (
    hasHeader &&
    (["name", "email", "company"].some((header) => !headers.includes(header)) ||
      headers.some((header) => !allowedHeaders.includes(header)))
  ) {
    throw new Error("CSV must contain name, email, and company columns only.");
  }

  const dataRows = hasHeader ? records.slice(1) : records;
  if (dataRows.length === 0) {
    throw new Error("CSV content must include at least one data row.");
  }

  return dataRows.map((row) => {
    if (row.length !== headers.length) {
      throw new Error("CSV rows must contain the same number of columns as the header.");
    }

    return Object.fromEntries(headers.map((header, index) => [header, row[index] ?? ""]));
  });
}
