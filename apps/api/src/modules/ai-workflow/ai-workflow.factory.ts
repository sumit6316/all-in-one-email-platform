import type { PrismaClient } from "../../generated/prisma/client.ts";
import { env } from "../../config/env.ts";
import { PrismaAiIntelligenceRepository } from "../ai-intelligence/ai-intelligence.repository.ts";
import { AiIntelligenceService } from "../ai-intelligence/ai-intelligence.service.ts";
import { GeminiClassifierProvider } from "../ai-intelligence/gemini-classifier.provider.ts";
import { PrismaReplyDraftRepository } from "../ai-reply-drafting/ai-reply-drafting.repository.ts";
import { AiReplyDraftingService } from "../ai-reply-drafting/ai-reply-drafting.service.ts";
import { GeminiReplyDraftProvider } from "../ai-reply-drafting/gemini-reply-draft.provider.ts";
import { PrismaApprovalRepository } from "../ai-approvals/ai-approvals.repository.ts";
import { AiApprovalService } from "../ai-approvals/ai-approvals.service.ts";
import { PrismaKnowledgeBaseRepository } from "../knowledge-base/knowledge-base.repository.ts";
import { OpenAIEmbeddingProvider } from "../knowledge-base/embedding-provider.service.ts";
import { KnowledgeRetrievalService } from "../knowledge-base/retrieval.service.ts";
import { PrismaWorkflowFailureRepository } from "./ai-workflow.repository.ts";
import { AiEmailWorkflowOrchestrator } from "./ai-workflow.service.ts";

export function createPrismaAiEmailWorkflowOrchestrator(
  prisma: PrismaClient,
): AiEmailWorkflowOrchestrator {
  const embeddingProvider = new OpenAIEmbeddingProvider({
    apiKey: env.EMBEDDING_API_KEY,
    model: env.EMBEDDING_MODEL,
  });
  return new AiEmailWorkflowOrchestrator(
    new AiIntelligenceService(
      new PrismaAiIntelligenceRepository(prisma),
      new GeminiClassifierProvider({
        apiKey: env.GEMINI_API_KEY,
        model: env.AI_INTELLIGENCE_MODEL,
      }),
    ),
    new AiReplyDraftingService(
      new PrismaReplyDraftRepository(prisma),
      new GeminiReplyDraftProvider({
        apiKey: env.GEMINI_API_KEY,
        model: env.AI_REPLY_DRAFT_MODEL,
      }),
      new KnowledgeRetrievalService(
        new PrismaKnowledgeBaseRepository(prisma),
        embeddingProvider,
      ),
    ),
    new AiApprovalService(new PrismaApprovalRepository(prisma)),
    new PrismaWorkflowFailureRepository(prisma),
  );
}
