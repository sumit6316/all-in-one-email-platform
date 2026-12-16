import { z } from "zod";
import { extractEmailAddresses } from "./email-parser.service.ts";

const emailTextSchema = z.string().trim().min(1).max(2_000);

const senderSchema = emailTextSchema
  .transform((value, context) => {
    const addresses = extractEmailAddresses(value);
    if (addresses.length !== 1) {
      context.addIssue({ code: "custom", message: "Expected exactly one sender address." });
      return z.NEVER;
    }
    return addresses[0]!;
  })
  .pipe(z.string().email().max(320));

function addressListSchema(minimum: number) {
  return z
    .union([emailTextSchema, z.array(emailTextSchema).max(50)])
    .transform((values, context) => {
      const items = Array.isArray(values) ? values : [values];
      const addresses: string[] = [];
      for (const item of items) {
        const extracted = extractEmailAddresses(item);
        if (extracted.length === 0) {
          context.addIssue({ code: "custom", message: "Invalid recipient address." });
          return z.NEVER;
        }
        addresses.push(...extracted);
      }
      return [...new Set(addresses)];
    })
    .pipe(z.array(z.string().email().max(320)).min(minimum).max(50));
}

const toAddressListSchema = addressListSchema(1);
const ccAddressListSchema = addressListSchema(0);
const providerMetadataSchema = z
  .record(z.string(), z.unknown())
  .optional()
  .refine((value) => value === undefined || Object.keys(value).length <= 32);

export const inboundEmailMessageSchema = z.object({
  providerMessageId: z.string().trim().min(1).max(255),
  providerThreadId: z.string().trim().min(1).max(255),
  from: senderSchema,
  to: toAddressListSchema,
  cc: ccAddressListSchema.optional().default([]),
  subject: z.string().max(998).optional().default(""),
  bodyText: z.string().max(100_000).nullable().optional().default(null),
  bodyHtmlRef: z
    .string()
    .max(500)
    .regex(/^[A-Za-z0-9._:/-]+$/)
    .nullable()
    .optional()
    .default(null),
  receivedAt: z.union([z.date(), z.string().datetime({ offset: true })]),
  providerMetadata: providerMetadataSchema,
}).strict();

export const trustedEmailAccountContextSchema = z.object({
  tenantId: z.string().uuid(),
  emailAccountId: z.string().uuid(),
});
