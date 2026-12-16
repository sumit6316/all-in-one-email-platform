import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../../generated/prisma/client.ts";
import { logger } from "../../logger.ts";
import { PrismaRulesExecutionRepository } from "./rules.execution.repository.ts";
import { RulesExecutionService } from "./rules.execution.service.ts";

const WORKER_INTERVAL_MILLISECONDS = 5_000;

export class RulesExecutionWorker {
  private readonly service: RulesExecutionService;
  private readonly workerId: string;
  private timer: NodeJS.Timeout | null = null;
  private currentRun: Promise<void> | null = null;

  constructor(
    service: RulesExecutionService,
    workerId = `rules-${randomUUID()}`,
  ) {
    this.service = service;
    this.workerId = workerId;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.runOnce();
    }, WORKER_INTERVAL_MILLISECONDS);
    this.timer.unref();
    void this.runOnce();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.currentRun;
  }

  async runOnce(): Promise<void> {
    if (this.currentRun) return this.currentRun;
    this.currentRun = this.service.runBatch(this.workerId)
      .catch((error: unknown) => {
        logger.error(
          {
            workerId: this.workerId,
            errorType: error instanceof Error ? error.name : "unknown",
          },
          "Rules execution worker batch failed",
        );
      })
      .finally(() => {
        this.currentRun = null;
      });
    return this.currentRun;
  }
}

export function createPrismaRulesExecutionWorker(
  prisma: PrismaClient,
): RulesExecutionWorker {
  return new RulesExecutionWorker(
    new RulesExecutionService(new PrismaRulesExecutionRepository(prisma)),
  );
}
