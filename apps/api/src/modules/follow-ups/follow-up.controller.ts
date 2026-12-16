import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { HttpError } from "../../errors/http-error.ts";
import {
  followUpIdSchema,
  followUpListQuerySchema,
  followUpRescheduleSchema,
  followUpSequenceIdSchema,
  followUpSequenceListQuerySchema,
  followUpSequenceSchema,
  followUpTenantSettingsSchema,
} from "./follow-up.validation.ts";
import { FollowUpService } from "./follow-up.service.ts";
import type { FollowUpActor } from "./follow-up.types.ts";

function parseOrThrow<T extends z.ZodType>(
  schema: T,
  value: unknown,
  message: string,
): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new HttpError(400, message);
  return parsed.data;
}

function getActor(request: Request): FollowUpActor {
  const auth = request.authContext;
  const tenant = request.tenantContext;
  if (!auth) throw new HttpError(401, "Authentication required.");
  if (!tenant) throw new HttpError(403, "Select an active tenant.");
  return { tenantId: tenant.tenantId, membershipId: tenant.membershipId, userId: auth.userId };
}

function getId(request: Request, key: "id" | "conversationId"): string {
  const schema = key === "id" ? followUpIdSchema : z.string().uuid();
  return parseOrThrow(schema, request.params[key], "Invalid identifier.");
}

export class FollowUpController {
  private readonly service: FollowUpService;

  constructor(service: FollowUpService) {
    this.service = service;
  }

  readonly createSequence = async (request: Request, response: Response, next: NextFunction) => {
    try {
      const input = parseOrThrow(followUpSequenceSchema, request.body, "Invalid follow-up sequence.");
      response.status(201).json({ sequence: await this.service.createSequence(getActor(request), input) });
    } catch (error) {
      next(error);
    }
  };

  readonly updateTenantSettings = async (request: Request, response: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(followUpTenantSettingsSchema, request.body, "Invalid follow-up settings.");
      const defaultTimeZone = await this.service.updateTenantTimeZone(getActor(request), body.defaultTimeZone);
      response.status(200).json({ settings: { defaultTimeZone } });
    } catch (error) {
      next(error);
    }
  };

  readonly listSequences = async (request: Request, response: Response, next: NextFunction) => {
    try {
      const query = parseOrThrow(followUpSequenceListQuerySchema, request.query, "Invalid pagination.");
      response.status(200).json(await this.service.listSequences(getActor(request).tenantId, query.page, query.limit));
    } catch (error) {
      next(error);
    }
  };

  readonly getSequence = async (request: Request, response: Response, next: NextFunction) => {
    try {
      const sequenceId = parseOrThrow(followUpSequenceIdSchema, request.params.id, "Invalid sequence ID.");
      response.status(200).json({ sequence: await this.service.getSequence(getActor(request).tenantId, sequenceId) });
    } catch (error) {
      next(error);
    }
  };

  readonly updateSequence = async (request: Request, response: Response, next: NextFunction) => {
    try {
      const actor = getActor(request);
      const sequenceId = parseOrThrow(followUpSequenceIdSchema, request.params.id, "Invalid sequence ID.");
      const input = parseOrThrow(followUpSequenceSchema, request.body, "Invalid follow-up sequence.");
      response.status(200).json({ sequence: await this.service.updateSequence(actor, sequenceId, input) });
    } catch (error) {
      next(error);
    }
  };

  readonly activateSequence = async (request: Request, response: Response, next: NextFunction) => {
    try {
      const sequenceId = parseOrThrow(followUpSequenceIdSchema, request.params.id, "Invalid sequence ID.");
      response.status(200).json({ sequence: await this.service.setSequenceActive(getActor(request), sequenceId, true) });
    } catch (error) {
      next(error);
    }
  };

  readonly deactivateSequence = async (request: Request, response: Response, next: NextFunction) => {
    try {
      const sequenceId = parseOrThrow(followUpSequenceIdSchema, request.params.id, "Invalid sequence ID.");
      response.status(200).json({ sequence: await this.service.setSequenceActive(getActor(request), sequenceId, false) });
    } catch (error) {
      next(error);
    }
  };

  readonly deleteSequence = async (request: Request, response: Response, next: NextFunction) => {
    try {
      const sequenceId = parseOrThrow(followUpSequenceIdSchema, request.params.id, "Invalid sequence ID.");
      await this.service.deleteSequence(getActor(request), sequenceId);
      response.status(204).end();
    } catch (error) {
      next(error);
    }
  };

  readonly scheduled = async (request: Request, response: Response, next: NextFunction) => {
    try {
      const query = parseOrThrow(followUpListQuerySchema, request.query, "Invalid follow-up query.");
      response.status(200).json(await this.service.listScheduled(getActor(request).tenantId, query));
    } catch (error) {
      next(error);
    }
  };

  readonly conversationFollowUps = async (request: Request, response: Response, next: NextFunction) => {
    try {
      const actor = getActor(request);
      const conversationId = getId(request, "conversationId");
      const query = parseOrThrow(followUpSequenceListQuerySchema, request.query, "Invalid pagination.");
      response.status(200).json(await this.service.listConversation(actor.tenantId, conversationId, query.page, query.limit));
    } catch (error) {
      next(error);
    }
  };

  readonly history = async (request: Request, response: Response, next: NextFunction) => {
    try {
      const query = parseOrThrow(followUpSequenceListQuerySchema, request.query, "Invalid pagination.");
      response.status(200).json(await this.service.listHistory(getActor(request).tenantId, query.page, query.limit));
    } catch (error) {
      next(error);
    }
  };

  readonly cancel = async (request: Request, response: Response, next: NextFunction) => {
    try {
      const id = parseOrThrow(followUpIdSchema, request.params.id, "Invalid follow-up ID.");
      response.status(200).json({ followUp: await this.service.cancel(getActor(request), id) });
    } catch (error) {
      next(error);
    }
  };

  readonly reschedule = async (request: Request, response: Response, next: NextFunction) => {
    try {
      const id = parseOrThrow(followUpIdSchema, request.params.id, "Invalid follow-up ID.");
      const body = parseOrThrow(followUpRescheduleSchema, request.body, "Invalid follow-up time.");
      response.status(200).json({
        followUp: await this.service.reschedule(getActor(request), id, new Date(body.scheduledFor)),
      });
    } catch (error) {
      next(error);
    }
  };
}
