import cors from "cors";
import express from "express";
import helmet from "helmet";
import { env } from "./config/env.ts";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.ts";
import { requestLogger } from "./middleware/request-logger.ts";
import { createHealthRouter, healthRouter } from "./routes/health.routes.ts";

export function createApp(databaseHealthCheck?: () => Promise<boolean>) {
  const app = express();

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(requestLogger);
  app.use(
    cors({
      origin: env.CORS_ORIGINS,
      credentials: false,
    }),
  );
  app.use(express.json({ limit: "1mb" }));

  app.use(
    "/api/health",
    databaseHealthCheck
      ? createHealthRouter(databaseHealthCheck)
      : healthRouter,
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
