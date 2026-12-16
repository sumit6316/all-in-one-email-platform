import { z } from "zod";

export const alertListQuerySchema = z.object({
  status: z.enum(["pending", "approved", "dismissed", "taken_over"]).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();

export const alertActionSchema = z.object({
  action: z.enum(["approve", "edit", "dismiss", "takeover"]),
  finalReply: z.string().trim().min(1).max(100_000).optional(),
}).strict().superRefine((input, context) => {
  if (input.action === "edit" && !input.finalReply) {
    context.addIssue({
      code: "custom",
      path: ["finalReply"],
      message: "A revised reply is required for the edit action.",
    });
  }
});

export const alertIdSchema = z.string().uuid();
