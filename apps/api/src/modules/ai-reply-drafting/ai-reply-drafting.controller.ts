import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { HttpError } from "../../errors/http-error.ts";
import { AiReplyDraftingService } from "./ai-reply-drafting.service.ts";
import {
  createReplyDraftSchema,
  draftIdSchema,
  draftListQuerySchema,
} from "./ai-reply-drafting.validation.ts";
import type { ReplyDraftActor } from "./ai-reply-drafting.types.ts";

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

function getActor(request: Request): ReplyDraftActor {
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

export class AiReplyDraftingController {
  private readonly service: AiReplyDraftingService;

  constructor(service: AiReplyDraftingService) {
    this.service = service;
  }

  readonly create = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const conversationId = parseOrThrow(
        draftIdSchema,
        request.params.conversationId,
        "Invalid conversation ID.",
      );
      const body = parseOrThrow(
        createReplyDraftSchema,
        request.body ?? {},
        "Invalid reply draft input.",
      );
      const result = await this.service.createDraft(
        getActor(request),
        conversationId,
        body,
      );
      response.status(result.status === "processing" ? 202 : 200).json(result);
    } catch (error) {
      next(error);
    }
  };

  readonly regenerate = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const conversationId = parseOrThrow(
        draftIdSchema,
        request.params.conversationId,
        "Invalid conversation ID.",
      );
      const body = parseOrThrow(
        createReplyDraftSchema,
        request.body ?? {},
        "Invalid reply draft input.",
      );
      const result = await this.service.createDraft(
        getActor(request),
        conversationId,
        body,
        true,
      );
      response.status(result.status === "processing" ? 202 : 200).json(result);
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
        "This endpoint does not accept a request body.",
      );
      const draftId = parseOrThrow(
        draftIdSchema,
        request.params.draftId,
        "Invalid reply draft ID.",
      );
      const draft = await this.service.getDraft(getActor(request), draftId);
      response.status(200).json({ draft });
    } catch (error) {
      next(error);
    }
  };

  readonly listForConversation = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const conversationId = parseOrThrow(
        draftIdSchema,
        request.params.conversationId,
        "Invalid conversation ID.",
      );
      const query = parseOrThrow(
        draftListQuerySchema,
        request.query,
        "Invalid reply draft query.",
      );
      const result = await this.service.listConversationDrafts(
        getActor(request),
        conversationId,
        query.page,
        query.limit,
      );
      response.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  readonly versions = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const draftId = parseOrThrow(
        draftIdSchema,
        request.params.draftId,
        "Invalid reply draft ID.",
      );
      const query = parseOrThrow(
        draftListQuerySchema,
        request.query,
        "Invalid reply draft query.",
      );
      const result = await this.service.listDraftVersions(
        getActor(request),
        draftId,
        query.page,
        query.limit,
      );
      response.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };
}
