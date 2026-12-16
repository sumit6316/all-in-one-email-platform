import express, { Router } from "express";
import { requirePermission } from "../../auth/permissions.ts";
import {
  authenticate,
  resolveTenantContext,
  type Authenticator,
} from "../../auth/auth.middleware.ts";
import { LeadController } from "./lead.controller.ts";
import { LeadImportService } from "./lead-import.service.ts";
import { LeadService } from "./lead.service.ts";
import type { LeadRepository } from "./lead.repository.ts";

export function createLeadRouter(
  authService: Authenticator,
  repository: LeadRepository,
): Router {
  const router = Router();
  const leadService = new LeadService(repository);
  const leadImportService = new LeadImportService(repository);
  const controller = new LeadController(leadService, leadImportService);

  router.use(authenticate(authService));
  router.use(resolveTenantContext(authService));

  router.get("/", requirePermission("leads:read"), controller.list);
  router.post("/", requirePermission("leads:create"), controller.create);
  router.post(
    "/import",
    requirePermission("leads:import"),
    express.text({
      type: ["text/csv", "application/csv", "text/plain"],
      limit: "1mb",
    }),
    controller.import,
  );
  router.get("/:leadId", requirePermission("leads:read"), controller.getById);
  router.patch("/:leadId", requirePermission("leads:update"), controller.update);
  router.delete("/:leadId", requirePermission("leads:delete"), controller.delete);

  return router;
}
