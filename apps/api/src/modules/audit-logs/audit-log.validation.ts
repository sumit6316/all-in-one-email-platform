import { z } from "zod";

const dateTime = z.string().datetime({ offset: true });

export const auditLogQuerySchema = z.object({
  from: dateTime.optional(),
  to: dateTime.optional(),
  event: z.string().trim().min(1).max(150).optional(),
  outcome: z.enum([
    "Sent",
    "Held_for_approval",
    "Blocked",
    "Taken_Over",
    "Dismissed",
    "Updated",
    "Failed",
    "Cancelled",
  ]).optional(),
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict().superRefine((query, context) => {
  if (query.from && query.to) {
    const from = Date.parse(query.from);
    const to = Date.parse(query.to);
    if (from >= to) {
      context.addIssue({
        code: "custom",
        path: ["to"],
        message: "The end of the range must be after its start.",
      });
    } else if (to - from > 90 * 24 * 60 * 60 * 1000) {
      context.addIssue({
        code: "custom",
        path: ["to"],
        message: "The date range cannot exceed 90 days.",
      });
    }
  }
});

export function parseAuditLogCursor(value: string | undefined) {
  if (!value) return null;
  try {
    const decoded = Buffer.from(value, "base64url").toString("utf8");
    const separator = decoded.indexOf("|");
    if (separator <= 0) return null;
    const timestamp = new Date(decoded.slice(0, separator));
    const id = decoded.slice(separator + 1);
    if (!Number.isFinite(timestamp.getTime()) || !z.string().uuid().safeParse(id).success) {
      return null;
    }
    return { timestamp, id };
  } catch {
    return null;
  }
}

export function encodeAuditLogCursor(timestamp: Date, id: string): string {
  return Buffer.from(`${timestamp.toISOString()}|${id}`, "utf8").toString("base64url");
}
