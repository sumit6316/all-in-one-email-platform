import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import {
  authenticate,
  resolveTenantContext,
  type Authenticator,
} from "../../auth/auth.middleware.ts";
import { authorize } from "../../auth/permissions.ts";
import { HttpError } from "../../errors/http-error.ts";
import { prisma } from "../../db/prisma.ts";
import { createPrismaAiEmailWorkflowOrchestrator } from "./ai-workflow.factory.ts";
import type { AiWorkflowOrchestrator, WorkflowActor } from "./ai-workflow.types.ts";
import { z } from "zod";

const messageIdSchema = z.string().uuid();
const emptyBodySchema = z.object({}).strict();

export function createAiWorkflowRouter(
  authService: Authenticator,
  workflow: AiWorkflowOrchestrator,
): Router {
  const router = Router();
  router.use(authenticate(authService));
  router.use(resolveTenantContext(authService));
  router.get(
    "/messages/:messageId/last-failure",
    authorize("ai:intelligence:read"),
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const parsedId = messageIdSchema.safeParse(request.params.messageId);
        if (!parsedId.success) throw new HttpError(400, "Invalid inbound message ID.");
        const tenant = request.tenantContext;
        if (!tenant) throw new HttpError(403, "Select an active tenant.");
        response.setHeader("Cache-Control", "no-store");
        response.status(200).json({ failure: await workflow.lastFailure(tenant.tenantId, parsedId.data) });
      } catch (error) {
        next(error);
      }
    },
  );
  router.post(
    "/messages/:messageId/retry",
    authorize(
      "ai:intelligence:run",
      "ai:replies:create",
      "ai:replies:submit",
    ),
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const parsedId = messageIdSchema.safeParse(request.params.messageId);
        if (!parsedId.success) throw new HttpError(400, "Invalid inbound message ID.");
        const body = emptyBodySchema.safeParse(request.body ?? {});
        if (!body.success) throw new HttpError(400, "This endpoint does not accept a request body.");
        const auth = request.authContext;
        const tenant = request.tenantContext;
        if (!auth) throw new HttpError(401, "Authentication required.");
        if (!tenant) throw new HttpError(403, "Select an active tenant.");
        const actor: WorkflowActor = {
          actorType: "user",
          tenantId: tenant.tenantId,
          membershipId: tenant.membershipId,
          userId: auth.userId,
        };
        workflow.schedule(actor, parsedId.data, true);
        response.status(202).json({
          status: "scheduled",
          messageId: parsedId.data,
          emailSent: false,
        });
      } catch (error) {
        next(error);
      }
    },
  );
  return router;
}

export function createPrismaAiWorkflowRouter(
  authService: Authenticator,
): Router {
  return createAiWorkflowRouter(
    authService,
    createPrismaAiEmailWorkflowOrchestrator(prisma),
  );
}
