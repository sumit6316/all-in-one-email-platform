import type { RequestHandler } from "express";
import { HttpError } from "../../errors/http-error.ts";
import { DevInboundService } from "./dev-inbound.service.ts";

export class DevInboundController {
  private readonly service: DevInboundService;

  constructor(service: DevInboundService) {
    this.service = service;
  }

  simulate: RequestHandler = async (request, response) => {
    const tenantId = request.tenantContext?.tenantId;
    if (!tenantId) throw new HttpError(403, "Select an active tenant.");
    response.status(202).json(await this.service.simulate(tenantId, request.body));
  };
}
