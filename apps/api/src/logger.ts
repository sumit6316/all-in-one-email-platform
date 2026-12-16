import pino from "pino";
import { env } from "./config/env.ts";

export const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "req.headers.x-csrf-token",
      "req.body.password",
      "req.body.refreshToken",
      "req.body.accessToken",
    ],
    censor: "[REDACTED]",
  },
});
