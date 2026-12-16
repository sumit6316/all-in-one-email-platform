import express, { Router } from "express";
import type { Authenticator } from "../../auth/auth.middleware.ts";
import { authenticate, resolveTenantContext } from "../../auth/auth.middleware.ts";
import { requirePermission } from "../../auth/permissions.ts";
import { env } from "../../config/env.ts";
import { DocumentExtractionService, DOCUMENT_MIME_TYPES, MAX_DOCUMENT_BYTES } from "./document-extraction.service.ts";
import { OpenAIEmbeddingProvider } from "./embedding-provider.service.ts";
import { KnowledgeApprovalService } from "./approval-workflow.service.ts";
import { KnowledgeBaseController } from "./knowledge-base.controller.ts";
import { KnowledgeBaseService } from "./knowledge-base.service.ts";
import { KnowledgeRetrievalService } from "./retrieval.service.ts";
import type {
  KnowledgeBaseRepository,
  KnowledgeEmbeddingProvider,
} from "./knowledge-base.types.ts";

export function createKnowledgeBaseRouter(
  authService: Authenticator,
  repository: KnowledgeBaseRepository,
  embeddingProvider: KnowledgeEmbeddingProvider = new OpenAIEmbeddingProvider({
    apiKey: env.EMBEDDING_API_KEY,
    model: env.EMBEDDING_MODEL,
  }),
): Router {
  const router = Router();
  const extractionService = new DocumentExtractionService();
  const knowledgeService = new KnowledgeBaseService(
    repository,
    embeddingProvider,
    extractionService,
    {
      chunkSize: env.KNOWLEDGE_CHUNK_SIZE,
      overlap: env.KNOWLEDGE_CHUNK_OVERLAP,
    },
  );
  const approvalService = new KnowledgeApprovalService(repository, knowledgeService);
  const retrievalService = new KnowledgeRetrievalService(repository, embeddingProvider);
  const controller = new KnowledgeBaseController(
    knowledgeService,
    approvalService,
    retrievalService,
  );
  const rawDocumentBody = express.raw({
    type: Object.values(DOCUMENT_MIME_TYPES),
    limit: MAX_DOCUMENT_BYTES,
  });

  router.use(authenticate(authService));
  router.use(resolveTenantContext(authService));

  router.get("/", requirePermission("knowledge:read"), controller.list);
  router.post("/retrieve", requirePermission("knowledge:retrieve"), controller.retrieve);
  router.post("/faqs", requirePermission("knowledge:create"), controller.createFaq);
  router.post("/websites", requirePermission("knowledge:create"), controller.createWebsite);
  router.post(
    "/documents",
    requirePermission("knowledge:create"),
    rawDocumentBody,
    controller.createDocument,
  );
  router.post("/", requirePermission("knowledge:create"), controller.create);
  router.get("/:entryId", requirePermission("knowledge:read"), controller.getById);
  router.patch("/:entryId", requirePermission("knowledge:update"), controller.update);
  router.delete("/:entryId", requirePermission("knowledge:delete"), controller.archive);
  router.post(
    "/:entryId/ingest",
    requirePermission("knowledge:create"),
    rawDocumentBody,
    controller.ingestDocument,
  );
  router.post(
    "/:entryId/website",
    requirePermission("knowledge:create"),
    controller.ingestWebsite,
  );
  router.post(
    "/:entryId/submit",
    requirePermission("knowledge:submit"),
    controller.submit,
  );
  router.post(
    "/:entryId/approve",
    requirePermission("knowledge:approve"),
    controller.approve,
  );
  router.post(
    "/:entryId/reject",
    requirePermission("knowledge:approve"),
    controller.reject,
  );
  router.post(
    "/:entryId/reindex",
    requirePermission("knowledge:update"),
    controller.reindex,
  );

  return router;
}
