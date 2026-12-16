import { HttpError } from "../../errors/http-error.ts";
import type { SystemStatusRepository } from "./system.types.ts";
import { systemPauseInputSchema } from "./system.validation.ts";

export class SystemService {
  private readonly repository: SystemStatusRepository;
  private readonly clock: () => Date;

  constructor(repository: SystemStatusRepository, clock: () => Date = () => new Date()) {
    this.repository = repository;
    this.clock = clock;
  }

  async getStatus(tenantId: string) {
    const status = await this.repository.getStatus(tenantId);
    if (!status) throw new HttpError(404, "System status not found.");
    return status;
  }

  async pause(
    tenantId: string,
    membershipId: string,
    input: unknown,
  ) {
    const parsed = systemPauseInputSchema.safeParse(input);
    if (!parsed.success) throw new HttpError(400, "Invalid system control request.");
    return this.repository.setPause(
      tenantId,
      membershipId,
      parsed.data.paused,
      parsed.data.paused ? parsed.data.reason ?? null : null,
      this.clock(),
    );
  }
}
