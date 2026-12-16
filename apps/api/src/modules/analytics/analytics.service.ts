import { HttpError } from "../../errors/http-error.ts";
import type { AnalyticsRepository } from "./analytics.types.ts";
import { analyticsQuerySchema } from "./analytics.validation.ts";

const MAX_RANGE_MS = 90 * 24 * 60 * 60 * 1000;

export class AnalyticsService {
  private readonly repository: AnalyticsRepository;
  private readonly clock: () => Date;

  constructor(repository: AnalyticsRepository, clock: () => Date = () => new Date()) {
    this.repository = repository;
    this.clock = clock;
  }

  async getMetrics(tenantId: string, input: unknown) {
    const parsed = analyticsQuerySchema.safeParse(input);
    if (!parsed.success) throw new HttpError(400, "Invalid analytics date range.");
    const to = parsed.data.to ? new Date(parsed.data.to) : this.clock();
    const from = parsed.data.from
      ? new Date(parsed.data.from)
      : new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);
    if (from >= to || to.getTime() - from.getTime() > MAX_RANGE_MS) {
      throw new HttpError(400, "The date range must be positive and cannot exceed 90 days.");
    }
    const metrics = await this.repository.getMetrics(tenantId, { from, to });
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      metrics,
    };
  }
}
