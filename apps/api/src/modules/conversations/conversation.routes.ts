import { Router } from "express";
import {
  authenticate,
  resolveTenantContext,
  type Authenticator,
} from "../../auth/auth.middleware.ts";
import { requirePermission } from "../../auth/permissions.ts";
import { ConversationAssignmentService } from "./conversation-assignment.service.ts";
import { ConversationController } from "./conversation.controller.ts";
import { ConversationQueryService } from "./conversation-query.service.ts";
import { ConversationService } from "./conversation.service.ts";
import { ConversationTakeoverService } from "./conversation-takeover.service.ts";
import type { ConversationRepository } from "./conversation.types.ts";

export function createConversationRouter(
  authService: Authenticator,
  repository: ConversationRepository,
): Router {
  const router = Router();
  const controller = new ConversationController(
    new ConversationQueryService(repository),
    new ConversationService(repository),
    new ConversationAssignmentService(repository),
    new ConversationTakeoverService(repository),
  );

  router.use(authenticate(authService));
  router.use(resolveTenantContext(authService));

  router.get("/", requirePermission("conversations:read"), controller.list);
  router.get("/recent-inbound", requirePermission("conversations:read"), controller.recentInbound);
  router.get(
    "/:conversationId/messages",
    requirePermission("conversations:read"),
    controller.messages,
  );
  router.get(
    "/:conversationId/alerts",
    requirePermission("conversations:read"),
    controller.alerts,
  );
  router.get(
    "/:conversationId",
    requirePermission("conversations:read"),
    controller.getById,
  );
  router.patch(
    "/:conversationId/status",
    requirePermission("conversations:update"),
    controller.updateStatus,
  );
  router.patch(
    "/:conversationId/assignment",
    requirePermission("conversations:assign"),
    controller.updateAssignment,
  );
  router.post(
    "/:conversationId/takeover",
    requirePermission("conversations:takeover"),
    controller.takeover,
  );
  router.post(
    "/:conversationId/release",
    requirePermission("conversations:takeover"),
    controller.release,
  );

  return router;
}
