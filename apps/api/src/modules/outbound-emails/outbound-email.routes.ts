import { Router } from "express";
import {
  authenticate,
  resolveTenantContext,
  type Authenticator,
} from "../../auth/auth.middleware.ts";
import { authorize, requirePermission } from "../../auth/permissions.ts";
import type { PrismaClient } from "../../generated/prisma/client.ts";
import { PrismaEmailAccountRepository } from "../email-accounts/email-account.repository.ts";
import { GmailClient } from "../email-accounts/gmail/gmail.client.ts";
import { GmailTokenService } from "../email-accounts/gmail/gmail.token.service.ts";
import { GoogleOAuthService } from "../email-accounts/oauth/google-oauth.service.ts";
import { PrismaOAuthStateRepository } from "../email-accounts/oauth/oauth-state.repository.ts";
import { CredentialEncryptionService } from "../email-accounts/security/credential-encryption.service.ts";
import { TokenRefreshService } from "../email-accounts/security/token-refresh.service.ts";
import { OutboundEmailController } from "./outbound-email.controller.ts";
import { PrismaOutboundEmailRepository } from "./outbound-email.repository.ts";
import { OutboundEmailService } from "./outbound-email.service.ts";

export function createOutboundEmailRouter(
  authService: Authenticator,
  repository: PrismaOutboundEmailRepository,
  gmail: GmailClient,
  tokenService: GmailTokenService,
): Router {
  return createOutboundEmailRouterWithService(
    authService,
    new OutboundEmailService(repository, gmail, tokenService),
  );
}

export function createOutboundEmailRouterWithService(
  authService: Authenticator,
  service: OutboundEmailService,
): Router {
  const router = Router();
  const controller = new OutboundEmailController(service);

  router.use(authenticate(authService));
  router.use(resolveTenantContext(authService));

  router.get("/messages", requirePermission("outbound:read"), controller.list);
  router.get(
    "/messages/:messageId",
    requirePermission("outbound:read"),
    controller.get,
  );
  router.post(
    "/messages/:messageId/send",
    requirePermission("outbound:send"),
    controller.send,
  );
  router.post(
    "/messages/:messageId/retry",
    authorize("outbound:send", "outbound:retry"),
    controller.retry,
  );
  router.post(
    "/messages/:messageId/reconcile",
    authorize("outbound:read", "outbound:reconcile"),
    controller.reconcile,
  );
  return router;
}

export function createPrismaOutboundEmailRouter(
  authService: Authenticator,
  prisma: PrismaClient,
): Router {
  return createOutboundEmailRouterWithService(
    authService,
    createPrismaOutboundEmailService(prisma, authService),
  );
}

export function createPrismaOutboundEmailService(
  prisma: PrismaClient,
  authService: Authenticator,
): OutboundEmailService {
  const encryption = new CredentialEncryptionService();
  const emailAccounts = new PrismaEmailAccountRepository(prisma);
  const oauth = new GoogleOAuthService(
    new PrismaOAuthStateRepository(prisma),
    encryption,
    authService,
  );
  const tokenService = new GmailTokenService(
    new TokenRefreshService(emailAccounts, encryption, oauth),
  );
  return new OutboundEmailService(
    new PrismaOutboundEmailRepository(prisma),
    new GmailClient(),
    tokenService,
  );
}
