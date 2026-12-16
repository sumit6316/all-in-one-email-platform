import { Router } from "express";
import { authenticate, resolveTenantContext, type Authenticator } from "../../auth/auth.middleware.ts";
import { requirePermission } from "../../auth/permissions.ts";
import { prisma } from "../../db/prisma.ts";
import { AuditLogController } from "./audit-log.controller.ts";
import { PrismaAuditLogRepository } from "./audit-log.repository.ts";
import { AuditLogService } from "./audit-log.service.ts";
import type { AuditLogRepository } from "./audit-log.types.ts";

export function createAuditLogRouter(
  authService: Authenticator,
  repository: AuditLogRepository,
): Router {
  const router = Router();
  const controller = new AuditLogController(new AuditLogService(repository));
  router.use(authenticate(authService));
  router.use(resolveTenantContext(authService));
  router.get("/", requirePermission("audit:read"), controller.list);
  return router;
}

export function createPrismaAuditLogRouter(authService: Authenticator): Router {
  return createAuditLogRouter(authService, new PrismaAuditLogRepository(prisma));
}
