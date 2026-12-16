import type { RequestHandler } from "express";
import { HttpError } from "../../errors/http-error.ts";
import { SystemService } from "./system.service.ts";

export class SystemController {
  private readonly service: SystemService;

  constructor(service: SystemService) {
    this.service = service;
  }

  getStatus: RequestHandler = async (request, response) => {
    const tenantId = request.tenantContext?.tenantId;
    if (!tenantId) throw new Error("Authenticated tenant context is missing.");
    response.json(await this.service.getStatus(tenantId));
  };

  pause: RequestHandler = async (request, response) => {
    const tenant = request.tenantContext;
    if (!tenant) throw new HttpError(403, "Select an active tenant.");
    response.json(await this.service.pause(
      tenant.tenantId,
      tenant.membershipId,
      request.body,
    ));
  };
}
