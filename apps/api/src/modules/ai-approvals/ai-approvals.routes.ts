import { Router } from "express";
import {
  authenticate,
  resolveTenantContext,
  type Authenticator,
} from "../../auth/auth.middleware.ts";
import { requirePermission } from "../../auth/permissions.ts";
import { prisma } from "../../db/prisma.ts";
import { AiApprovalController } from "./ai-approvals.controller.ts";
import { PrismaApprovalRepository } from "./ai-approvals.repository.ts";
import { AiApprovalService } from "./ai-approvals.service.ts";
import type { ApprovalRepository } from "./ai-approvals.types.ts";

export function createAiApprovalRouter(
  authService: Authenticator,
  repository: ApprovalRepository,
): Router {
  const router = Router();
  const controller = new AiApprovalController(new AiApprovalService(repository));
  router.use(authenticate(authService));
  router.use(resolveTenantContext(authService));

  router.get("/", requirePermission("ai:replies:review"), controller.list);
  router.get("/:approvalId", requirePermission("ai:replies:review"), controller.get);
  router.post(
    "/drafts/:draftId/submit",
    requirePermission("ai:replies:submit"),
    controller.submit,
  );
  router.post(
    "/:approvalId/approve",
    requirePermission("ai:replies:approve"),
    controller.approve,
  );
  router.post(
    "/:approvalId/dismiss",
    requirePermission("ai:replies:approve"),
    controller.dismiss,
  );
  router.post(
    "/:approvalId/request-changes",
    requirePermission("ai:replies:approve"),
    controller.requestChanges,
  );
  return router;
}

export function createPrismaAiApprovalRouter(
  authService: Authenticator,
): Router {
  return createAiApprovalRouter(
    authService,
    new PrismaApprovalRepository(prisma),
  );
}
