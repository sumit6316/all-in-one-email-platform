import { z } from "zod";

const categorySchema = z.enum([
  "company_intro",
  "pricing_policy",
  "booking_link",
  "tone_guidelines",
  "other",
]);

const sourceTypeSchema = z.enum([
  "manual",
  "faq",
  "pdf",
  "docx",
  "txt",
  "website",
]);

const httpsUrlSchema = z
  .string()
  .trim()
  .url()
  .max(2048)
  .refine((value) => {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  }, "Source URL must be HTTPS and must not contain credentials, query parameters, or fragments.");

const boundedContent = z.string().trim().min(1).max(500_000);

export const knowledgeEntryIdSchema = z.string().uuid();

export const documentSourceQuerySchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    category: categorySchema,
  })
  .strict();

export const createKnowledgeSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    category: categorySchema,
    content: boundedContent,
    sourceType: z.enum(["manual", "faq"]).default("manual"),
  })
  .strict();

export const createFaqSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    category: categorySchema,
    question: z.string().trim().min(1).max(2000),
    answer: boundedContent,
  })
  .strict();

export const updateKnowledgeSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    category: categorySchema.optional(),
    content: boundedContent.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Provide at least one field to update.");

export const knowledgeListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(1_000_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    q: z.string().trim().max(200).optional(),
    category: categorySchema.optional(),
    sourceType: sourceTypeSchema.optional(),
    approvalStatus: z.enum(["draft", "pending", "approved", "rejected"]).optional(),
  })
  .strict()
  .transform(({ q, ...query }) => ({
    ...query,
    ...(q ? { search: q } : {}),
  }));

export const websiteIngestionSchema = z
  .object({
    sourceUrl: httpsUrlSchema,
    title: z.string().trim().min(1).max(200).optional(),
    category: categorySchema.optional(),
    content: boundedContent,
  })
  .strict();

export const createWebsiteSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    category: categorySchema,
    sourceUrl: httpsUrlSchema,
    content: boundedContent,
  })
  .strict();

export const knowledgeRejectionSchema = z.object({}).strict();

export const knowledgeRetrievalSchema = z
  .object({
    query: z.string().trim().min(3).max(2000),
    limit: z.coerce.number().int().min(1).max(20).default(5),
    minimumSimilarity: z.coerce.number().min(0).max(1).default(0.3),
  })
  .strict();

export type CreateKnowledgeInput = z.infer<typeof createKnowledgeSchema>;
export type CreateFaqInput = z.infer<typeof createFaqSchema>;
export type UpdateKnowledgeInput = z.infer<typeof updateKnowledgeSchema>;
export type KnowledgeListInput = z.infer<typeof knowledgeListQuerySchema>;
export type WebsiteIngestionInput = z.infer<typeof websiteIngestionSchema>;
export type CreateWebsiteInput = z.infer<typeof createWebsiteSchema>;
export type KnowledgeRetrievalInput = z.infer<typeof knowledgeRetrievalSchema>;
