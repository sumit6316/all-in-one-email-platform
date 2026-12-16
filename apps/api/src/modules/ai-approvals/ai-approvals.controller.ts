import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { HttpError } from "../../errors/http-error.ts";
import { AiApprovalService } from "./ai-approvals.service.ts";
import {
  approvalIdSchema,
  approvalListQuerySchema,
  requestChangesSchema,
} from "./ai-approvals.validation.ts";
import type { ApprovalActor } from "./ai-approvals.types.ts";

const emptyBodySchema = z.object({}).strict();

function parseOrThrow<T extends z.ZodType>(
  schema: T,
  value: unknown,
  message: string,
): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new HttpError(400, message);
  return parsed.data;
}

function getActor(request: Request): ApprovalActor {
  const auth = request.authContext;
  const tenant = request.tenantContext;
  if (!auth) throw new HttpError(401, "Authentication required.");
  if (!tenant) throw new HttpError(403, "Select an active tenant.");
  return {
    tenantId: tenant.tenantId,
    membershipId: tenant.membershipId,
    userId: auth.userId,
    actorType: "user",
  };
}

export class AiApprovalController {
  private readonly service: AiApprovalService;

  constructor(service: AiApprovalService) {
    this.service = service;
  }

  readonly list = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query = parseOrThrow(
        approvalListQuerySchema,
        request.query,
        "Invalid approval list query.",
      );
      response.status(200).json(await this.service.list(getActor(request), query));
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
      const approvalId = parseOrThrow(
        approvalIdSchema,
        request.params.approvalId,
        "Invalid approval request ID.",
      );
      response.status(200).json(await this.service.get(getActor(request), approvalId));
    } catch (error) {
      next(error);
    }
  };

  readonly submit = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      parseOrThrow(emptyBodySchema, request.body ?? {}, "This endpoint does not accept a request body.");
      const draftId = parseOrThrow(
        approvalIdSchema,
        request.params.draftId,
        "Invalid reply draft ID.",
      );
      const result = await this.service.submit(getActor(request), draftId);
      response.status(result.existing ? 200 : 201).json(result);
    } catch (error) {
      next(error);
    }
  };

  readonly approve = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      parseOrThrow(emptyBodySchema, request.body ?? {}, "This endpoint does not accept a request body.");
      const approvalId = parseOrThrow(
        approvalIdSchema,
        request.params.approvalId,
        "Invalid approval request ID.",
      );
      const result = await this.service.decide(getActor(request), approvalId, "approve");
      response.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  readonly dismiss = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      parseOrThrow(emptyBodySchema, request.body ?? {}, "This endpoint does not accept a request body.");
      const approvalId = parseOrThrow(
        approvalIdSchema,
        request.params.approvalId,
        "Invalid approval request ID.",
      );
      const result = await this.service.decide(getActor(request), approvalId, "dismiss");
      response.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  readonly requestChanges = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      parseOrThrow(
        requestChangesSchema,
        request.body,
        "Invalid revised reply draft.",
      );
      const approvalId = parseOrThrow(
        approvalIdSchema,
        request.params.approvalId,
        "Invalid approval request ID.",
      );
      const result = await this.service.requestChanges(
        getActor(request),
        approvalId,
        request.body,
      );
      response.status(201).json(result);
    } catch (error) {
      next(error);
    }
  };
}
