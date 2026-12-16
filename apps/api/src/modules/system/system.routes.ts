import { Router } from "express";
import { authenticate, resolveTenantContext, type Authenticator } from "../../auth/auth.middleware.ts";
import { requirePermission } from "../../auth/permissions.ts";
import { prisma } from "../../db/prisma.ts";
import { SystemController } from "./system.controller.ts";
import { PrismaSystemStatusRepository } from "./system.repository.ts";
import { SystemService } from "./system.service.ts";
import type { SystemStatusRepository } from "./system.types.ts";

export function createSystemRouter(
  authService: Authenticator,
  repository: SystemStatusRepository,
): Router {
  const router = Router();
  const controller = new SystemController(new SystemService(repository));
  router.use(authenticate(authService));
  router.use(resolveTenantContext(authService));
  router.get("/status", requirePermission("system:read"), controller.getStatus);
  router.post("/pause", requirePermission("system:control"), controller.pause);
  return router;
}

export function createPrismaSystemRouter(authService: Authenticator): Router {
  return createSystemRouter(authService, new PrismaSystemStatusRepository(prisma));
}
