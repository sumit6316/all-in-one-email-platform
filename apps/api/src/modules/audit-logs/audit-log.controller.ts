import type { RequestHandler } from "express";
import { AuditLogService } from "./audit-log.service.ts";

export class AuditLogController {
  private readonly service: AuditLogService;

  constructor(service: AuditLogService) {
    this.service = service;
  }

  list: RequestHandler = async (request, response) => {
    const tenantId = request.tenantContext?.tenantId;
    if (!tenantId) throw new Error("Authenticated tenant context is missing.");
    response.json(await this.service.list(tenantId, request.query));
  };
}
