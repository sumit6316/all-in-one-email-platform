import { Router } from "express";
import {
  authenticate,
  resolveTenantContext,
  type Authenticator,
} from "../../auth/auth.middleware.ts";
import { requirePermission } from "../../auth/permissions.ts";
import { env } from "../../config/env.ts";
import { AiIntelligenceController } from "./ai-intelligence.controller.ts";
import { AiIntelligenceService } from "./ai-intelligence.service.ts";
import { GeminiClassifierProvider } from "./gemini-classifier.provider.ts";
import type {
  IntelligenceClassifier,
  IntelligenceRepository,
} from "./ai-intelligence.types.ts";

export function createAiIntelligenceRouter(
  authService: Authenticator,
  repository: IntelligenceRepository,
  classifier: IntelligenceClassifier = new GeminiClassifierProvider({
    apiKey: env.GEMINI_API_KEY,
    model: env.AI_INTELLIGENCE_MODEL,
  }),
): Router {
  const router = Router();
  const controller = new AiIntelligenceController(
    new AiIntelligenceService(repository, classifier),
  );
  router.use(authenticate(authService));
  router.use(resolveTenantContext(authService));

  router.post(
    "/analyze/:messageId",
    requirePermission("ai:intelligence:run"),
    controller.analyze,
  );
  router.get(
    "/conversations/:conversationId",
    requirePermission("ai:intelligence:read"),
    controller.history,
  );
  router.get(
    "/:analysisId",
    requirePermission("ai:intelligence:read"),
    controller.get,
  );
  router.post(
    "/:analysisId/reanalyze",
    requirePermission("ai:intelligence:run"),
    controller.reanalyze,
  );
  return router;
}
