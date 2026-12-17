import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { HttpError } from "../../errors/http-error.ts";
import { ConversationAssignmentService } from "./conversation-assignment.service.ts";
import { ConversationQueryService } from "./conversation-query.service.ts";
import { ConversationService } from "./conversation.service.ts";
import { ConversationTakeoverService } from "./conversation-takeover.service.ts";
import {
  conversationAssignmentSchema,
  conversationIdSchema,
  conversationListQuerySchema,
  conversationMessageQuerySchema,
  conversationStatusUpdateSchema,
} from "./conversation.validation.ts";
import type { ConversationContext } from "./conversation.types.ts";

function parseOrThrow<T extends z.ZodType>(
  schema: T,
  value: unknown,
  message: string,
): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new HttpError(400, message);
  return parsed.data;
}

function getContext(request: Request): ConversationContext {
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

function getConversationId(request: Request): string {
  return parseOrThrow(
    conversationIdSchema,
    request.params.conversationId,
    "Invalid conversation ID.",
  );
}

export class ConversationController {
  private readonly queryService: ConversationQueryService;
  private readonly conversationService: ConversationService;
  private readonly assignmentService: ConversationAssignmentService;
  private readonly takeoverService: ConversationTakeoverService;

  constructor(
    queryService: ConversationQueryService,
    conversationService: ConversationService,
    assignmentService: ConversationAssignmentService,
    takeoverService: ConversationTakeoverService,
  ) {
    this.queryService = queryService;
    this.conversationService = conversationService;
    this.assignmentService = assignmentService;
    this.takeoverService = takeoverService;
  }

  readonly list = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query = parseOrThrow(
        conversationListQuerySchema,
        request.query,
        "Invalid conversation query.",
      );
      const result = await this.queryService.list(getContext(request).tenantId, query);
      response.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  readonly recentInbound = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const messages = await this.queryService.recentInbound(getContext(request).tenantId);
      response.status(200).json({ messages });
    } catch (error) {
      next(error);
    }
  };

  readonly getById = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const context = getContext(request);
      const result = await this.queryService.getById(
        context.tenantId,
        getConversationId(request),
      );
      response.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  readonly messages = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const context = getContext(request);
      const query = parseOrThrow(
        conversationMessageQuerySchema,
        request.query,
        "Invalid message pagination.",
      );
      const result = await this.queryService.messages(
        context.tenantId,
        getConversationId(request),
        query.page,
        query.limit,
      );
      response.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  readonly alerts = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const context = getContext(request);
      const alerts = await this.queryService.alerts(
        context.tenantId,
        getConversationId(request),
      );
      response.status(200).json({ alerts });
    } catch (error) {
      next(error);
    }
  };

  readonly updateStatus = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const input = parseOrThrow(
        conversationStatusUpdateSchema,
        request.body,
        "Invalid conversation status.",
      );
      const result = await this.conversationService.updateStatus(
        getContext(request),
        getConversationId(request),
        input.status,
      );
      response.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  readonly updateAssignment = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const input = parseOrThrow(
        conversationAssignmentSchema,
        request.body,
        "Invalid conversation assignment.",
      );
      const result = await this.assignmentService.assign(
        getContext(request),
        getConversationId(request),
        input.membershipId,
      );
      response.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  readonly takeover = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.takeoverService.start(
        getContext(request),
        getConversationId(request),
      );
      response.status(201).json(result);
    } catch (error) {
      next(error);
    }
  };

  readonly release = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.takeoverService.end(
        getContext(request),
        getConversationId(request),
      );
      response.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };
}
