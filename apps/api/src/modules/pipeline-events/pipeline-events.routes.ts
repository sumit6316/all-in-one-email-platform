import { Router } from "express";
import { authenticate, resolveTenantContext, type Authenticator } from "../../auth/auth.middleware.ts";
import { requirePermission } from "../../auth/permissions.ts";
import { prisma } from "../../db/prisma.ts";
import { PipelineEventController } from "./pipeline-events.controller.ts";
import { PrismaPipelineEventRepository } from "./pipeline-events.repository.ts";
import { PipelineEventService } from "./pipeline-events.service.ts";
import type { PipelineEventRepository } from "./pipeline-events.types.ts";

export function createPipelineEventRouter(
  authService: Authenticator,
  repository: PipelineEventRepository,
): Router {
  const router = Router();
  const controller = new PipelineEventController(new PipelineEventService(repository));
  router.use(authenticate(authService));
  router.use(resolveTenantContext(authService));
  router.get("/", requirePermission("pipeline:read"), controller.stream);
  return router;
}

export function createPrismaPipelineEventRouter(authService: Authenticator): Router {
  return createPipelineEventRouter(authService, new PrismaPipelineEventRepository(prisma));
}
