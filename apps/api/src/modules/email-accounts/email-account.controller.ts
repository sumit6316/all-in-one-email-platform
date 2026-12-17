import type { NextFunction, Request, Response } from "express";
import { HttpError } from "../../errors/http-error.ts";
import type { Authenticator } from "../../auth/auth.middleware.ts";
import type { EmailAccountService } from "./email-account.service.ts";
import { getConfiguredPermissions } from "../../auth/permissions.ts";
import type { WorkflowActor } from "../ai-workflow/ai-workflow.types.ts";
import {
  emailAccountIdSchema,
  gmailSyncOptionsSchema,
  googleOAuthCallbackSchema,
} from "./email-account.validation.ts";

function getTenantId(request: Request): string {
  const tenantId = request.tenantContext?.tenantId;
  if (!tenantId) throw new HttpError(403, "Select an active tenant.");
  return tenantId;
}

function getOAuthContext(request: Request): { userId: string; sessionId: string; tenantId: string } {
  const auth = request.authContext;
  if (!auth) throw new HttpError(401, "Authentication required.");
  if (!auth.activeTenantId) throw new HttpError(403, "Select an active tenant.");
  return {
    userId: auth.userId,
    sessionId: auth.sessionId,
    tenantId: auth.activeTenantId,
  };
}

function getAccountId(request: Request): string {
  const parsed = emailAccountIdSchema.safeParse(request.params.accountId);
  if (!parsed.success) throw new HttpError(400, "Invalid email account ID.");
  return parsed.data;
}

function getWorkflowSyncContext(request: Request): {
  actor: WorkflowActor;
  permissions: string[];
} {
  const auth = request.authContext;
  const tenant = request.tenantContext;
  if (!auth) throw new HttpError(401, "Authentication required.");
  if (!tenant) throw new HttpError(403, "Select an active tenant.");
  return {
    actor: {
      actorType: "user",
      tenantId: tenant.tenantId,
      membershipId: tenant.membershipId,
      userId: auth.userId,
    },
    permissions: getConfiguredPermissions(tenant.role.permissions),
  };
}

export class EmailAccountController {
  private readonly service: EmailAccountService;
  private readonly authService: Authenticator;

  constructor(service: EmailAccountService, authService: Authenticator) {
    this.service = service;
    this.authService = authService;
  }

  readonly list = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      response.setHeader("Cache-Control", "no-store");
      response.status(200).json({
        emailAccounts: await this.service.list(getTenantId(request)),
      });
    } catch (error) {
      next(error);
    }
  };

  readonly get = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      response.setHeader("Cache-Control", "no-store");
      response.status(200).json(
        await this.service.get(getTenantId(request), getAccountId(request)),
      );
    } catch (error) {
      next(error);
    }
  };

  readonly connect = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const context = getOAuthContext(request);
      const authorizationUrl = await this.service.authorizationUrl({
        tenantId: context.tenantId,
        sessionId: context.sessionId,
      });
      response.setHeader("Cache-Control", "no-store");
      response.status(200).json({ authorizationUrl });
    } catch (error) {
      next(error);
    }
  };

  readonly callback = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    response.setHeader("Cache-Control", "no-store");
    try {
      const parsed = googleOAuthCallbackSchema.safeParse(request.query);
      if (!parsed.success) throw new HttpError(400, "Invalid Google authorization callback.");
      const account = await this.service.completeOAuth(
        {
          state: parsed.data.state,
          ...(parsed.data.code ? { code: parsed.data.code } : {}),
          ...(parsed.data.error ? { providerError: parsed.data.error } : {}),
        },
        this.authService,
      );
      response.status(200).json({ emailAccount: account });
    } catch (error) {
      next(error);
    }
  };

  readonly sync = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      response.setHeader("Cache-Control", "no-store");
      const raw: unknown = request.body;
      const emptyBody = raw === undefined || raw === null ||
        (typeof raw === "object" && !Array.isArray(raw) && Object.keys(raw).length === 0);
      const parsed = gmailSyncOptionsSchema.safeParse(emptyBody ? { mode: "default" } : raw);
      if (!parsed.success) {
        throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid sync options.");
      }
      response.status(200).json(
        await this.service.sync(
          getTenantId(request),
          getAccountId(request),
          getWorkflowSyncContext(request),
          parsed.data,
        ),
      );
    } catch (error) {
      next(error);
    }
  };

  readonly disconnect = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      await this.service.disconnect(getTenantId(request), getAccountId(request));
      response.status(204).end();
    } catch (error) {
      next(error);
    }
  };
}
