import type { RequestHandler } from "express";
import { AnalyticsService } from "./analytics.service.ts";

export class AnalyticsController {
  private readonly service: AnalyticsService;

  constructor(service: AnalyticsService) {
    this.service = service;
  }

  getMetrics: RequestHandler = async (request, response) => {
    const tenantId = request.tenantContext?.tenantId;
    if (!tenantId) throw new Error("Authenticated tenant context is missing.");
    response.json(await this.service.getMetrics(tenantId, request.query));
  };
}
