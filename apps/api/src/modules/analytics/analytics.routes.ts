import { Router } from "express";
import { authenticate, resolveTenantContext, type Authenticator } from "../../auth/auth.middleware.ts";
import { requirePermission } from "../../auth/permissions.ts";
import { prisma } from "../../db/prisma.ts";
import { AnalyticsController } from "./analytics.controller.ts";
import { PrismaAnalyticsRepository } from "./analytics.repository.ts";
import { AnalyticsService } from "./analytics.service.ts";
import type { AnalyticsRepository } from "./analytics.types.ts";

export function createAnalyticsRouter(
  authService: Authenticator,
  repository: AnalyticsRepository,
): Router {
  const router = Router();
  const controller = new AnalyticsController(new AnalyticsService(repository));
  router.use(authenticate(authService));
  router.use(resolveTenantContext(authService));
  router.get("/", requirePermission("analytics:read"), controller.getMetrics);
  return router;
}

export function createPrismaAnalyticsRouter(authService: Authenticator): Router {
  return createAnalyticsRouter(authService, new PrismaAnalyticsRepository(prisma));
}
