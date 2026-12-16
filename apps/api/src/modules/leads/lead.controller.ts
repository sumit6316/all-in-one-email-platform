import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { HttpError } from "../../errors/http-error.ts";
import type { LeadImportSourceType } from "./lead.types.ts";
import { LeadImportService } from "./lead-import.service.ts";
import { LeadService } from "./lead.service.ts";
import {
  createLeadSchema,
  leadImportRequestSchema,
  leadListQuerySchema,
  MAX_IMPORT_ROWS,
  parseCsvLeads,
  updateLeadSchema,
} from "./lead.validation.ts";

const leadIdSchema = z.string().uuid();

function getTenantId(request: Request): string {
  const tenantId = request.tenantContext?.tenantId;
  if (!tenantId) throw new HttpError(403, "Select an active tenant.");
  return tenantId;
}

function getUserId(request: Request): string {
  const userId = request.authContext?.userId;
  if (!userId) throw new HttpError(401, "Authentication required.");
  return userId;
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

function getLeadId(request: Request): string {
  return parseOrThrow(leadIdSchema, request.params.leadId, "Invalid lead ID.");
}

export class LeadController {
  private readonly leadService: LeadService;
  private readonly leadImportService: LeadImportService;

  constructor(leadService: LeadService, leadImportService: LeadImportService) {
    this.leadService = leadService;
    this.leadImportService = leadImportService;
  }

  readonly list = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const tenantId = getTenantId(request);
      const query = parseOrThrow(
        leadListQuerySchema,
        request.query,
        "Invalid lead query.",
      );
      response.status(200).json(await this.leadService.list(tenantId, query));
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
      const lead = await this.leadService.getById(
        getTenantId(request),
        getLeadId(request),
      );
      response.status(200).json(lead);
    } catch (error) {
      next(error);
    }
  };

  readonly create = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const input = parseOrThrow(
        createLeadSchema,
        request.body,
        "Invalid lead details.",
      );
      const lead = await this.leadService.create(getTenantId(request), input);
      response.status(201).json(lead);
    } catch (error) {
      next(error);
    }
  };

  readonly update = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const input = parseOrThrow(
        updateLeadSchema,
        request.body,
        "Invalid lead details.",
      );
      const lead = await this.leadService.update(
        getTenantId(request),
        getLeadId(request),
        input,
      );
      response.status(200).json(lead);
    } catch (error) {
      next(error);
    }
  };

  readonly delete = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      await this.leadService.softDelete(getTenantId(request), getLeadId(request));
      response.status(204).end();
    } catch (error) {
      next(error);
    }
  };

  readonly import = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const tenantId = getTenantId(request);
      let sourceType: LeadImportSourceType;
      let rows: unknown[];

      if (typeof request.body === "string") {
        sourceType = "csv";
        try {
          rows = parseCsvLeads(request.body);
        } catch (error) {
          const message =
            error instanceof Error ? error.message : "Invalid CSV content.";
          throw new HttpError(400, message);
        }
        if (rows.length > MAX_IMPORT_ROWS) {
          throw new HttpError(
            400,
            `Imports are limited to ${MAX_IMPORT_ROWS} rows.`,
          );
        }
      } else {
        sourceType = "json";
        const payload = parseOrThrow(
          leadImportRequestSchema,
          request.body,
          `Provide between 1 and ${MAX_IMPORT_ROWS} leads.`,
        );
        rows = payload.leads;
      }

      const summary = await this.leadImportService.importRows(
        tenantId,
        getUserId(request),
        sourceType,
        rows,
      );
      response.status(200).json(summary);
    } catch (error) {
      next(error);
    }
  };
}
