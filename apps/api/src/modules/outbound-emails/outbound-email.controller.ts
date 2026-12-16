import type { NextFunction, Request, Response } from "express";
import { HttpError } from "../../errors/http-error.ts";
import {
  emptyOutboundBodySchema,
  outboundListQuerySchema,
  outboundMessageIdSchema,
} from "./outbound-email.validation.ts";
import { OutboundEmailService } from "./outbound-email.service.ts";
import type { OutboundActor } from "./outbound-email.types.ts";

function getActor(request: Request): OutboundActor {
  const auth = request.authContext;
  const tenant = request.tenantContext;
  if (!auth) throw new HttpError(401, "Authentication required.");
  if (!tenant) throw new HttpError(403, "Select an active tenant.");
  return {
    tenantId: tenant.tenantId,
    membershipId: tenant.membershipId,
    userId: auth.userId,
  };
}

function parseMessageId(request: Request): string {
  const parsed = outboundMessageIdSchema.safeParse(request.params.messageId);
  if (!parsed.success) throw new HttpError(400, "Invalid outbound message ID.");
  return parsed.data;
}

function parseEmptyBody(request: Request): void {
  const parsed = emptyOutboundBodySchema.safeParse(request.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, "This endpoint does not accept a request body.");
  }
}

export class OutboundEmailController {
  private readonly service: OutboundEmailService;

  constructor(service: OutboundEmailService) {
    this.service = service;
  }

  readonly list = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const parsed = outboundListQuerySchema.safeParse(request.query);
      if (!parsed.success) throw new HttpError(400, "Invalid outbound message query.");
      response.setHeader("Cache-Control", "no-store");
      response.status(200).json(
        await this.service.list(getActor(request).tenantId, parsed.data),
      );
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
      response.status(200).json({
        message: await this.service.get(getActor(request).tenantId, parseMessageId(request)),
      });
    } catch (error) {
      next(error);
    }
  };

  readonly send = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      parseEmptyBody(request);
      response.setHeader("Cache-Control", "no-store");
      response.status(200).json(
        await this.service.send(getActor(request), parseMessageId(request)),
      );
    } catch (error) {
      next(error);
    }
  };

  readonly retry = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      parseEmptyBody(request);
      response.setHeader("Cache-Control", "no-store");
      response.status(200).json(
        await this.service.send(getActor(request), parseMessageId(request), "retry"),
      );
    } catch (error) {
      next(error);
    }
  };

  readonly reconcile = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      parseEmptyBody(request);
      response.setHeader("Cache-Control", "no-store");
      response.status(200).json(
        await this.service.reconcile(getActor(request), parseMessageId(request)),
      );
    } catch (error) {
      next(error);
    }
  };
}
