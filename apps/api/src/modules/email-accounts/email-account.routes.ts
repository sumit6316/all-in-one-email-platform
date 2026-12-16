import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { authenticate, resolveTenantContext, type Authenticator } from "../../auth/auth.middleware.ts";
import { requirePermission } from "../../auth/permissions.ts";
import type { PrismaClient } from "../../generated/prisma/client.ts";
import { EmailAccountController } from "./email-account.controller.ts";
import { EmailAccountService } from "./email-account.service.ts";
import { PrismaEmailAccountRepository, type EmailAccountRepository } from "./email-account.repository.ts";
import { GmailClient } from "./gmail/gmail.client.ts";
import { GmailMessageService } from "./gmail/gmail.message.service.ts";
import { GmailProfileService } from "./gmail/gmail.profile.service.ts";
import { GmailTokenService } from "./gmail/gmail.token.service.ts";
import { GoogleOAuthService } from "./oauth/google-oauth.service.ts";
import { PrismaOAuthStateRepository } from "./oauth/oauth-state.repository.ts";
import { CredentialEncryptionService } from "./security/credential-encryption.service.ts";
import { TokenRefreshService } from "./security/token-refresh.service.ts";
import { InboundEmailService } from "../inbound-emails/inbound-email.service.ts";
import { PrismaInboundEmailRepository } from "../inbound-emails/inbound-email.repository.ts";
import { createPrismaAiEmailWorkflowOrchestrator } from "../ai-workflow/ai-workflow.factory.ts";
import type { AiWorkflowOrchestrator } from "../ai-workflow/ai-workflow.types.ts";

export function createEmailAccountRouter(
  authService: Authenticator,
  prisma: PrismaClient,
  repository: EmailAccountRepository = new PrismaEmailAccountRepository(prisma),
  aiWorkflow: AiWorkflowOrchestrator = createPrismaAiEmailWorkflowOrchestrator(prisma),
): Router {
  const router = Router();
  const encryption = new CredentialEncryptionService();
  const oauth = new GoogleOAuthService(
    new PrismaOAuthStateRepository(prisma),
    encryption,
    authService,
  );
  const gmailClient = new GmailClient();
  const tokenRefresh = new TokenRefreshService(repository, encryption, oauth);
  const service = new EmailAccountService(
    repository,
    oauth,
    encryption,
    new GmailProfileService(gmailClient),
    new GmailMessageService(gmailClient),
    new GmailTokenService(tokenRefresh),
    new InboundEmailService(new PrismaInboundEmailRepository(prisma)),
    aiWorkflow,
  );
  const controller = new EmailAccountController(service, authService);

  router.get(
    "/google/callback",
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 30,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
    controller.callback,
  );

  router.use(authenticate(authService));
  router.use(resolveTenantContext(authService));

  router.get("/", requirePermission("email-accounts:read"), controller.list);
  router.get(
    "/google/connect",
    requirePermission("email-accounts:connect"),
    controller.connect,
  );
  router.get("/:accountId", requirePermission("email-accounts:read"), controller.get);
  router.post(
    "/:accountId/sync",
    requirePermission("email-accounts:sync"),
    controller.sync,
  );
  router.delete(
    "/:accountId",
    requirePermission("email-accounts:disconnect"),
    controller.disconnect,
  );

  return router;
}
