import type { RequestHandler } from "express";
import { Router } from "express";
import { authenticate, resolveTenantContext, type Authenticator } from "../../auth/auth.middleware.ts";
import { requirePermission } from "../../auth/permissions.ts";
import { prisma } from "../../db/prisma.ts";
import { HttpError } from "../../errors/http-error.ts";
import { PrismaConversationRepository } from "../conversations/conversation.repository.ts";
import { ConversationQueryService } from "../conversations/conversation-query.service.ts";
import { ConversationTakeoverService } from "../conversations/conversation-takeover.service.ts";
import { AlertController } from "./alert.controller.ts";
import { PrismaAlertRepository } from "./alert.repository.ts";
import { AlertService } from "./alert.service.ts";
import type { AlertRepository } from "./alert.types.ts";
import { alertActionSchema } from "./alert.validation.ts";

const requireActionPermission: RequestHandler = (request, response, next) => {
  const action = alertActionSchema.safeParse(request.body);
  if (!action.success) {
    next(new HttpError(400, "Invalid alert action."));
    return;
  }
  const permission = action.data.action === "takeover"
    ? "conversations:takeover"
    : "ai:replies:approve";
  requirePermission(permission)(request, response, next);
};

export function createAlertRouter(
  authService: Authenticator,
  repository: AlertRepository,
  takeover: ConversationTakeoverService,
  conversations: ConversationQueryService,
): Router {
  const router = Router();
  const controller = new AlertController(
    new AlertService(repository, takeover, conversations),
  );
  router.use(authenticate(authService));
  router.use(resolveTenantContext(authService));
  router.get("/", requirePermission("conversations:read"), controller.list);
  router.post("/:id/action", requireActionPermission, controller.action);
  return router;
}

export function createPrismaAlertRouter(authService: Authenticator): Router {
  const conversationRepository = new PrismaConversationRepository(prisma);
  return createAlertRouter(
    authService,
    new PrismaAlertRepository(prisma),
    new ConversationTakeoverService(conversationRepository),
    new ConversationQueryService(conversationRepository),
  );
}
