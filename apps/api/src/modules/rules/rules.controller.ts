import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { HttpError } from "../../errors/http-error.ts";
import { getConfiguredPermissions } from "../../auth/permissions.ts";
import { agentRulesSchema } from "./rules.validation.ts";
import { RulesService } from "./rules.service.ts";
import type { RulesActor } from "./rules.types.ts";

function getActor(request: Request): RulesActor {
  const auth = request.authContext;
  const tenant = request.tenantContext;
  if (!auth) throw new HttpError(401, "Authentication required.");
  if (!tenant) throw new HttpError(403, "Select an active tenant.");
  return {
    tenantId: tenant.tenantId,
    membershipId: tenant.membershipId,
    userId: auth.userId,
    permissions: getConfiguredPermissions(tenant.role.permissions),
  };
}

function parseOrThrow<T extends z.ZodType>(
  schema: T,
  value: unknown,
  message: string,
): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new HttpError(400, message);
  return parsed.data;
}

export class RulesController {
  private readonly service: RulesService;

  constructor(service: RulesService) {
    this.service = service;
  }

  readonly get = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const actor = getActor(request);
      response.status(200).json(await this.service.get(actor.tenantId));
    } catch (error) {
      next(error);
    }
  };

  readonly put = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const actor = getActor(request);
      const input = parseOrThrow(
        agentRulesSchema,
        request.body,
        "Invalid agent rules configuration.",
      );
      response.status(200).json(await this.service.update(actor, input));
    } catch (error) {
      next(error);
    }
  };
}
