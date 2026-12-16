import { Router } from "express";
import {
  authenticate,
  resolveTenantContext,
  type Authenticator,
} from "../../auth/auth.middleware.ts";
import { requirePermission } from "../../auth/permissions.ts";
import { env } from "../../config/env.ts";
import type { PrismaClient } from "../../generated/prisma/client.ts";
import { KnowledgeApprovalService } from "../knowledge-base/approval-workflow.service.ts";
import { OpenAIEmbeddingProvider } from "../knowledge-base/embedding-provider.service.ts";
import { KnowledgeBaseService } from "../knowledge-base/knowledge-base.service.ts";
import { PrismaKnowledgeBaseRepository } from "../knowledge-base/knowledge-base.repository.ts";
import { RulesController } from "./rules.controller.ts";
import { PrismaRulesRepository } from "./rules.repository.ts";
import { RulesService } from "./rules.service.ts";

export function createRulesRouter(
  authService: Authenticator,
  service: RulesService,
): Router {
  const router = Router();
  const controller = new RulesController(service);
  router.use(authenticate(authService));
  router.use(resolveTenantContext(authService));

  router.get("/", requirePermission("rules:read"), controller.get);
  router.put("/", requirePermission("rules:update"), controller.put);
  return router;
}

export function createPrismaRulesRouter(
  authService: Authenticator,
  prisma: PrismaClient,
): Router {
  const knowledgeRepository = new PrismaKnowledgeBaseRepository(prisma);
  const knowledgeService = new KnowledgeBaseService(
    knowledgeRepository,
    new OpenAIEmbeddingProvider({
      apiKey: env.EMBEDDING_API_KEY,
      model: env.EMBEDDING_MODEL,
    }),
  );
  const approvalService = new KnowledgeApprovalService(
    knowledgeRepository,
    knowledgeService,
  );
  return createRulesRouter(
    authService,
    new RulesService(
      new PrismaRulesRepository(prisma),
      knowledgeService,
      approvalService,
    ),
  );
}
