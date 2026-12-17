import { z } from "zod";

export const emailAccountIdSchema = z.string().uuid();

const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Dates must be valid YYYY-MM-DD values.")
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
  }, {
    message: "Dates must be valid YYYY-MM-DD values.",
  });

export const gmailSyncOptionsSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("default") }).strict(),
  z
    .object({ mode: z.literal("dateRange"), from: dateOnly, to: dateOnly })
    .strict()
    .refine((value) => value.from <= value.to, {
      message: "The From date must not be after the To date.",
    }),
  z
    .object({
      mode: z.literal("latest"),
      limit: z
        .number("Limit must be a number.")
        .int("Limit must be a whole number.")
        .min(1, "Limit must be between 1 and 100.")
        .max(100, "Limit must be between 1 and 100."),
    })
    .strict(),
]);

export type GmailSyncOptions = z.infer<typeof gmailSyncOptionsSchema>;

export const googleOAuthCallbackSchema = z
  .object({
    state: z.string().min(40).max(100),
    code: z.string().max(4096).optional(),
    error: z.string().max(100).optional(),
    error_description: z.string().max(500).optional(),
    error_uri: z.string().max(1000).optional(),
    scope: z.string().max(2000).optional(),
    authuser: z.string().max(100).optional(),
    prompt: z.string().max(100).optional(),
    hd: z.string().max(255).optional(),
    iss: z.string().max(255).optional(),
  })
  .strict();
