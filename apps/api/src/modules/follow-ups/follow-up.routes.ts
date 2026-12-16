import { Router } from "express";
import {
  authenticate,
  resolveTenantContext,
  type Authenticator,
} from "../../auth/auth.middleware.ts";
import { requirePermission } from "../../auth/permissions.ts";
import type { PrismaClient } from "../../generated/prisma/client.ts";
import { FollowUpController } from "./follow-up.controller.ts";
import { PrismaFollowUpRepository } from "./follow-up.repository.ts";
import { FollowUpService } from "./follow-up.service.ts";

export function createFollowUpRouter(
  authService: Authenticator,
  service: FollowUpService,
): Router {
  const router = Router();
  const controller = new FollowUpController(service);
  router.use(authenticate(authService));
  router.use(resolveTenantContext(authService));

  router.post("/sequences", requirePermission("followups:create"), controller.createSequence);
  router.patch("/settings", requirePermission("followups:manage"), controller.updateTenantSettings);
  router.get("/sequences", requirePermission("followups:read"), controller.listSequences);
  router.get("/sequences/:id", requirePermission("followups:read"), controller.getSequence);
  router.patch("/sequences/:id", requirePermission("followups:update"), controller.updateSequence);
  router.delete("/sequences/:id", requirePermission("followups:delete"), controller.deleteSequence);
  router.post("/sequences/:id/activate", requirePermission("followups:manage"), controller.activateSequence);
  router.post("/sequences/:id/deactivate", requirePermission("followups:manage"), controller.deactivateSequence);
  router.get("/scheduled", requirePermission("followups:read"), controller.scheduled);
  router.get("/conversations/:conversationId", requirePermission("followups:read"), controller.conversationFollowUps);
  router.get("/history", requirePermission("followups:read"), controller.history);
  router.post("/:id/cancel", requirePermission("followups:cancel"), controller.cancel);
  router.post("/:id/reschedule", requirePermission("followups:manage"), controller.reschedule);

  return router;
}

export function createPrismaFollowUpRouter(
  authService: Authenticator,
  prisma: PrismaClient,
): Router {
  return createFollowUpRouter(authService, new FollowUpService(new PrismaFollowUpRepository(prisma)));
}
