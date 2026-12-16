import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const durationSchema = z.string().regex(/^[1-9]\d{0,4}(s|m|h|d)$/, "Use a positive duration such as 15m or 30d");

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
});

const parsedEnvironment = environmentSchema.safeParse(process.env);

if (!parsedEnvironment.success) {
  const details = parsedEnvironment.error.issues
    .map((issue) => `${issue.path.join(".") || "environment"}: ${issue.message}`)
    .join("; ");
  throw new Error(`Invalid backend environment configuration: ${details}`);
}

export const env = parsedEnvironment.data;
