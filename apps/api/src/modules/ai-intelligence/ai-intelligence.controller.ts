import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { HttpError } from "../../errors/http-error.ts";
import { AiIntelligenceService } from "./ai-intelligence.service.ts";
import {
  analysisIdSchema,
  intelligenceHistoryQuerySchema,
} from "./ai-intelligence.validation.ts";
import type { IntelligenceActor } from "./ai-intelligence.types.ts";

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

function getActor(request: Request): IntelligenceActor {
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

export class AiIntelligenceController {
  private readonly service: AiIntelligenceService;

  constructor(service: AiIntelligenceService) {
    this.service = service;
  }

  readonly analyze = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      parseOrThrow(
        emptyBodySchema,
        request.body ?? {},
        "AI analysis does not accept a request body.",
      );
      const messageId = parseOrThrow(
        analysisIdSchema,
        request.params.messageId,
        "Invalid email message ID.",
      );
      const result = await this.service.analyze(getActor(request), messageId);
      response.status(result.processing ? 202 : 200).json(result);
    } catch (error) {
      next(error);
    }
  };

  readonly history = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const conversationId = parseOrThrow(
        analysisIdSchema,
        request.params.conversationId,
        "Invalid conversation ID.",
      );
      const query = parseOrThrow(
        intelligenceHistoryQuerySchema,
        request.query,
        "Invalid intelligence history query.",
      );
      const result = await this.service.history(
        getActor(request).tenantId,
        conversationId,
        query.page,
        query.limit,
      );
      response.status(200).json(result);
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
      parseOrThrow(
        emptyBodySchema,
        request.body ?? {},
        "Re-analysis does not accept a request body.",
      );
      const analysisId = parseOrThrow(
        analysisIdSchema,
        request.params.analysisId,
        "Invalid intelligence analysis ID.",
      );
      const analysis = await this.service.get(
        getActor(request).tenantId,
        analysisId,
      );
      response.status(200).json({ analysis });
    } catch (error) {
      next(error);
    }
  };

  readonly reanalyze = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const analysisId = parseOrThrow(
        analysisIdSchema,
        request.params.analysisId,
        "Invalid intelligence analysis ID.",
      );
      const result = await this.service.reanalyze(getActor(request), analysisId);
      response.status(result.processing ? 202 : 200).json(result);
    } catch (error) {
      next(error);
    }
  };
}
