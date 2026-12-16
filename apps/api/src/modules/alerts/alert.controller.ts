import type { RequestHandler } from "express";
import { HttpError } from "../../errors/http-error.ts";
import { AlertService } from "./alert.service.ts";

export class AlertController {
  private readonly service: AlertService;

  constructor(service: AlertService) {
    this.service = service;
  }

  list: RequestHandler = async (request, response) => {
    const tenantId = request.tenantContext?.tenantId;
    if (!tenantId) throw new HttpError(403, "Select an active tenant.");
    response.json(await this.service.list(tenantId, request.query));
  };

  action: RequestHandler = async (request, response) => {
    const tenant = request.tenantContext;
    const auth = request.authContext;
    if (!tenant || !auth) throw new HttpError(403, "Select an active tenant.");
    response.json(await this.service.action(
      {
        tenantId: tenant.tenantId,
        membershipId: tenant.membershipId,
        userId: auth.userId,
      },
      request.params.id,
      request.body,
    ));
  };
}
