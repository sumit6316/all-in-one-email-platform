import { Router } from "express";
import {
  authenticate,
  resolveTenantContext,
  type Authenticator,
} from "../../auth/auth.middleware.ts";
import { requirePermission } from "../../auth/permissions.ts";
import { env } from "../../config/env.ts";
import { prisma } from "../../db/prisma.ts";
import { OpenAIEmbeddingProvider } from "../knowledge-base/embedding-provider.service.ts";
import { PrismaKnowledgeBaseRepository } from "../knowledge-base/knowledge-base.repository.ts";
import { KnowledgeRetrievalService } from "../knowledge-base/retrieval.service.ts";
import type { KnowledgeBaseRepository, KnowledgeEmbeddingProvider } from "../knowledge-base/knowledge-base.types.ts";
import { AiReplyDraftingController } from "./ai-reply-drafting.controller.ts";
import { PrismaReplyDraftRepository } from "./ai-reply-drafting.repository.ts";
import { AiReplyDraftingService } from "./ai-reply-drafting.service.ts";
import { GeminiReplyDraftProvider } from "./gemini-reply-draft.provider.ts";
import type {
  ReplyDraftRepository,
  ReplyGenerationProvider,
} from "./ai-reply-drafting.types.ts";

export function createAiReplyDraftingRouter(
  authService: Authenticator,
  repository: ReplyDraftRepository,
  knowledgeRepository: KnowledgeBaseRepository = new PrismaKnowledgeBaseRepository(prisma),
  embeddingProvider: KnowledgeEmbeddingProvider = new OpenAIEmbeddingProvider({
    apiKey: env.EMBEDDING_API_KEY,
    model: env.EMBEDDING_MODEL,
  }),
  provider: ReplyGenerationProvider = new GeminiReplyDraftProvider({
    apiKey: env.GEMINI_API_KEY,
    model: env.AI_REPLY_DRAFT_MODEL,
  }),
): Router {
  const router = Router();
  const retrievalService = new KnowledgeRetrievalService(
    knowledgeRepository,
    embeddingProvider,
  );
  const controller = new AiReplyDraftingController(
    new AiReplyDraftingService(repository, provider, retrievalService),
  );

  router.use(authenticate(authService));
  router.use(resolveTenantContext(authService));

  router.get(
    "/conversations/:conversationId",
    requirePermission("ai:replies:read"),
    controller.listForConversation,
  );
  router.post(
    "/conversations/:conversationId/draft",
    requirePermission("ai:replies:create"),
    controller.create,
  );
  router.post(
    "/conversations/:conversationId/regenerate",
    requirePermission("ai:replies:create"),
    controller.regenerate,
  );
  router.get(
    "/:draftId/versions",
    requirePermission("ai:replies:read"),
    controller.versions,
  );
  router.get(
    "/:draftId",
    requirePermission("ai:replies:read"),
    controller.get,
  );
  return router;
}

export function createPrismaAiReplyDraftingRouter(
  authService: Authenticator,
): Router {
  return createAiReplyDraftingRouter(
    authService,
    new PrismaReplyDraftRepository(prisma),
    new PrismaKnowledgeBaseRepository(prisma),
  );
}
