import cors from "cors";
import express from "express";
import helmet from "helmet";
import { env } from "./config/env.ts";
import { AuthService } from "./auth/auth.service.ts";
import { prisma } from "./db/prisma.ts";
import { PrismaAuthRepository } from "./auth/prisma-auth.repository.ts";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.ts";
import { requestLogger } from "./middleware/request-logger.ts";
import { createHealthRouter, healthRouter } from "./routes/health.routes.ts";
import { createAuthRouter } from "./routes/auth.routes.ts";
import { createLeadRouter } from "./modules/leads/lead.routes.ts";
import { PrismaLeadRepository } from "./modules/leads/lead.repository.ts";
import { createEmailAccountRouter } from "./modules/email-accounts/email-account.routes.ts";
import { createConversationRouter } from "./modules/conversations/conversation.routes.ts";
import { PrismaConversationRepository } from "./modules/conversations/conversation.repository.ts";
import { createKnowledgeBaseRouter } from "./modules/knowledge-base/knowledge-base.routes.ts";
import { PrismaKnowledgeBaseRepository } from "./modules/knowledge-base/knowledge-base.repository.ts";
import { createAiIntelligenceRouter } from "./modules/ai-intelligence/ai-intelligence.routes.ts";
import { PrismaAiIntelligenceRepository } from "./modules/ai-intelligence/ai-intelligence.repository.ts";
import { createPrismaAiReplyDraftingRouter } from "./modules/ai-reply-drafting/ai-reply-drafting.routes.ts";
import { createPrismaAiApprovalRouter } from "./modules/ai-approvals/ai-approvals.routes.ts";
import { createPrismaAiEmailWorkflowOrchestrator } from "./modules/ai-workflow/ai-workflow.factory.ts";
import { createAiWorkflowRouter } from "./modules/ai-workflow/ai-workflow.routes.ts";
import { createPrismaOutboundEmailRouter } from "./modules/outbound-emails/outbound-email.routes.ts";
import { createPrismaFollowUpRouter } from "./modules/follow-ups/follow-up.routes.ts";
import { createPrismaRulesRouter } from "./modules/rules/rules.routes.ts";
import { createPrismaAuditLogRouter } from "./modules/audit-logs/audit-log.routes.ts";
import { createPrismaSystemRouter } from "./modules/system/system.routes.ts";
import { createPrismaAlertRouter } from "./modules/alerts/alert.routes.ts";
import { createPrismaAnalyticsRouter } from "./modules/analytics/analytics.routes.ts";
import { createPrismaPipelineEventRouter } from "./modules/pipeline-events/pipeline-events.routes.ts";
import { createPrismaDevInboundRouter } from "./modules/dev-inbound/dev-inbound.routes.ts";

export function createApp(
  databaseHealthCheck?: () => Promise<boolean>,
  authServiceOverride?: AuthService,
) {
  const app = express();
  const authService =
    authServiceOverride ?? new AuthService(new PrismaAuthRepository(prisma));
  const aiWorkflow = createPrismaAiEmailWorkflowOrchestrator(prisma);

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(requestLogger);
  app.use(
    cors({
      origin: env.CORS_ORIGINS,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "1mb" }));

  app.use("/api/auth", createAuthRouter(authService));
  app.use(
    "/api/leads",
    createLeadRouter(authService, new PrismaLeadRepository(prisma)),
  );
  app.use(
    "/api/email-accounts",
    createEmailAccountRouter(authService, prisma, undefined, aiWorkflow),
  );
  app.use(
    "/api/conversations",
    createConversationRouter(
      authService,
      new PrismaConversationRepository(prisma),
    ),
  );
  app.use(
    "/api/knowledge-base",
    createKnowledgeBaseRouter(
      authService,
      new PrismaKnowledgeBaseRepository(prisma),
    ),
  );
  app.use(
    "/api/ai/intelligence",
    createAiIntelligenceRouter(
      authService,
      new PrismaAiIntelligenceRepository(prisma),
    ),
  );
  app.use(
    "/api/ai/replies",
    createPrismaAiReplyDraftingRouter(authService),
  );
  app.use(
    "/api/ai/approvals",
    createPrismaAiApprovalRouter(authService),
  );
  app.use(
    "/api/ai/workflows",
    createAiWorkflowRouter(authService, aiWorkflow),
  );
  app.use(
    "/api/outbound",
    createPrismaOutboundEmailRouter(authService, prisma),
  );
  app.use(
    "/api/follow-ups",
    createPrismaFollowUpRouter(authService, prisma),
  );
  app.use(
    "/api/rules",
    createPrismaRulesRouter(authService, prisma),
  );
  app.use("/api/logs", createPrismaAuditLogRouter(authService));
  app.use("/api/system", createPrismaSystemRouter(authService));
  app.use("/api/alerts", createPrismaAlertRouter(authService));
  app.use("/api/metrics", createPrismaAnalyticsRouter(authService));
  app.use("/api/events", createPrismaPipelineEventRouter(authService));
  app.use(
    "/api/dev/inbound",
    createPrismaDevInboundRouter(authService, env.NODE_ENV),
  );
  app.use(
    "/api/health",
    databaseHealthCheck
      ? createHealthRouter(databaseHealthCheck)
      : healthRouter,
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
