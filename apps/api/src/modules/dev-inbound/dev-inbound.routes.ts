import { Router } from "express";
import { authenticate, resolveTenantContext, type Authenticator } from "../../auth/auth.middleware.ts";
import { requirePermission } from "../../auth/permissions.ts";
import { prisma } from "../../db/prisma.ts";
import { PrismaInboundEmailRepository } from "../inbound-emails/inbound-email.repository.ts";
import { InboundEmailService } from "../inbound-emails/inbound-email.service.ts";
import { DevInboundController } from "./dev-inbound.controller.ts";
import { PrismaDevInboundRepository } from "./dev-inbound.repository.ts";
import { DevInboundService } from "./dev-inbound.service.ts";
import type { DevInboundDependencies } from "./dev-inbound.types.ts";

export function createDevInboundRouter(
  authService: Authenticator,
  dependencies: DevInboundDependencies,
  nodeEnv: string,
): Router {
  const router = Router();
  if (nodeEnv !== "development") return router;
  const controller = new DevInboundController(new DevInboundService(dependencies));
  router.use(authenticate(authService));
  router.use(resolveTenantContext(authService));
  router.post("/simulate", requirePermission("inbound:simulate"), controller.simulate);
  return router;
}

export function createPrismaDevInboundRouter(authService: Authenticator, nodeEnv: string): Router {
  return createDevInboundRouter(
    authService,
    {
      repository: new PrismaDevInboundRepository(prisma),
      processor: new InboundEmailService(new PrismaInboundEmailRepository(prisma)),
    },
    nodeEnv,
  );
}
