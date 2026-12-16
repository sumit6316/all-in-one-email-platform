import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const durationSchema = z.string().regex(/^[1-9]\d{0,4}(s|m|h|d)$/, "Use a positive duration such as 15m or 30d");
const optionalEnvString = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().trim().min(1).optional(),
);
const optionalEnvUrl = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().trim().url().optional(),
);

dotenv.config({
  path: fileURLToPath(new URL("../../.env", import.meta.url)),
  override: false,
});

const environmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().trim().min(1).default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(5000),
  CORS_ORIGINS: z
    .string()
    .default("http://localhost:5173")
    .transform((value) => value.split(",").map((origin) => origin.trim()).filter(Boolean))
    .pipe(
      z
        .array(z.string().url().refine((origin) => /^https?:\/\//.test(origin), "Must use HTTP or HTTPS"))
        .refine(
          (origins) => origins.every((origin) => new URL(origin).origin === origin),
          "Each entry must be an origin without a path",
        )
        .min(1),
    ),
  JWT_ACCESS_SECRET: z.string().min(32, "Must contain at least 32 characters"),
  JWT_ACCESS_EXPIRES_IN: durationSchema.default("15m"),
  JWT_ISSUER: z.string().trim().min(1).default("all-in-one-email-api"),
  JWT_AUDIENCE: z.string().trim().min(1).default("all-in-one-email-web"),
  REFRESH_TOKEN_EXPIRES_IN: durationSchema.default("30d"),
  AUTH_COOKIE_NAME: z.string().regex(/^[A-Za-z0-9_-]+$/).default("aio_refresh"),
  AUTH_CSRF_COOKIE_NAME: z.string().regex(/^[A-Za-z0-9_-]+$/).default("aio_csrf"),
  AUTH_COOKIE_DOMAIN: z.string().trim().min(1).optional(),
  AUTH_COOKIE_PATH: z.string().startsWith("/").default("/api/auth"),
  AUTH_COOKIE_SECURE: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  AUTH_COOKIE_SAME_SITE: z.enum(["lax", "strict", "none"]).default("lax"),
  BCRYPT_ROUNDS: z.coerce.number().int().min(10).max(15).default(12),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  DATABASE_URL: z
    .string()
    .trim()
    .min(1)
    .refine((value) => /^postgres(?:ql)?:\/\//.test(value), "Must be a PostgreSQL connection URL"),
  DIRECT_URL: z
    .string()
    .trim()
    .min(1)
    .refine((value) => /^postgres(?:ql)?:\/\//.test(value), "Must be a PostgreSQL connection URL"),
  GOOGLE_CLIENT_ID: optionalEnvString,
  GOOGLE_CLIENT_SECRET: optionalEnvString,
  GOOGLE_REDIRECT_URI: optionalEnvUrl.refine(
    (value) => value === undefined || /^https?:\/\//.test(value),
    "Must use HTTP or HTTPS",
  ),
  TOKEN_ENCRYPTION_KEY: optionalEnvString,
  TOKEN_ENCRYPTION_KEY_VERSION: optionalEnvString.refine(
    (value) => value === undefined || value.length <= 64,
    "Must not exceed 64 characters",
  ),
  EMBEDDING_API_KEY: optionalEnvString,
  EMBEDDING_MODEL: z.string().trim().min(1).max(200).default("text-embedding-3-small"),
  GEMINI_API_KEY: optionalEnvString,
  AI_INTELLIGENCE_MODEL: z.string().trim().min(1).max(200).default("gemini-2.5-flash-lite"),
  AI_REPLY_DRAFT_MODEL: z.string().trim().min(1).max(200).default("gemini-2.5-flash-lite"),
  KNOWLEDGE_CHUNK_SIZE: z.coerce.number().int().min(100).max(6000).default(2400),
  KNOWLEDGE_CHUNK_OVERLAP: z.coerce.number().int().min(0).max(5999).default(240),
}).superRefine((configuration, context) => {
  if (configuration.NODE_ENV === "production" && !configuration.AUTH_COOKIE_SECURE) {
    context.addIssue({
      code: "custom",
      path: ["AUTH_COOKIE_SECURE"],
      message: "Must be true in production",
    });
  }
  if (configuration.AUTH_COOKIE_SAME_SITE === "none" && !configuration.AUTH_COOKIE_SECURE) {
    context.addIssue({
      code: "custom",
      path: ["AUTH_COOKIE_SECURE"],
      message: "Must be true when AUTH_COOKIE_SAME_SITE is none",
    });
  }
  if (
    configuration.NODE_ENV === "production" &&
    configuration.GOOGLE_REDIRECT_URI &&
    !configuration.GOOGLE_REDIRECT_URI.startsWith("https://")
  ) {
    context.addIssue({
      code: "custom",
      path: ["GOOGLE_REDIRECT_URI"],
      message: "Must use HTTPS in production",
    });
  }
  if (configuration.KNOWLEDGE_CHUNK_OVERLAP >= configuration.KNOWLEDGE_CHUNK_SIZE) {
    context.addIssue({
      code: "custom",
      path: ["KNOWLEDGE_CHUNK_OVERLAP"],
      message: "Must be smaller than KNOWLEDGE_CHUNK_SIZE",
    });
  }
});

const parsedEnvironment = environmentSchema.safeParse(process.env);

if (!parsedEnvironment.success) {
  const details = parsedEnvironment.error.issues
    .map((issue) => `${issue.path.join(".") || "environment"}: ${issue.message}`)
    .join("; ");
  throw new Error(`Invalid backend environment configuration: ${details}`);
}

export const env = parsedEnvironment.data;
