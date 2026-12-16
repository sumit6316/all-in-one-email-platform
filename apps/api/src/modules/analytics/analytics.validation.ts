import { z } from "zod";

export const analyticsQuerySchema = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
}).strict().superRefine((query, context) => {
  if (!query.from || !query.to) return;
  const from = Date.parse(query.from);
  const to = Date.parse(query.to);
  if (from >= to) {
    context.addIssue({ code: "custom", path: ["to"], message: "The end must be after the start." });
  } else if (to - from > 90 * 24 * 60 * 60 * 1000) {
    context.addIssue({ code: "custom", path: ["to"], message: "The date range cannot exceed 90 days." });
  }
});
