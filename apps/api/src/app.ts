import cors from "cors";
import express from "express";
import helmet from "helmet";
import { env } from "./config/env.ts";
import { AuthService } from "./auth/auth.service.ts";
import { prisma } from "./db/prisma.ts";
import { PrismaAuthRepository } from "./auth/prisma-auth.repository.ts";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.ts";
import { requestLogger } from "./middleware/request-logger.ts";
import { createHealthRouter, healthRouter } from "./routes/health.routes.ts";
import { createAuthRouter } from "./routes/auth.routes.ts";

export function createApp(
  databaseHealthCheck?: () => Promise<boolean>,
  authServiceOverride?: AuthService,
) {
  const app = express();
  const authService =
    authServiceOverride ?? new AuthService(new PrismaAuthRepository(prisma));

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(requestLogger);
  app.use(
    cors({
      origin: env.CORS_ORIGINS,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "1mb" }));

  app.use("/api/auth", createAuthRouter(authService));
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
