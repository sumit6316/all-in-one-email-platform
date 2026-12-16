import type { PrismaClient } from "../../generated/prisma/client.ts";
import type { SystemStatusDto, SystemStatusRepository } from "./system.types.ts";
import { HttpError } from "../../errors/http-error.ts";

export class PrismaSystemStatusRepository implements SystemStatusRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async getStatus(tenantId: string): Promise<SystemStatusDto | null> {
    const control = await this.prisma.systemControl.findUnique({
      where: { tenantId },
      select: {
        state: true,
        sendingPaused: true,
        pauseReason: true,
        updatedAt: true,
      },
    });
    if (control) {
      return {
        state: control.state,
        sendingPaused: control.sendingPaused,
        pauseReason: control.pauseReason,
        updatedAt: control.updatedAt.toISOString(),
      };
    }

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { createdAt: true },
    });
    if (!tenant) return null;
    return {
      state: "paused",
      sendingPaused: true,
      pauseReason: "System controls are not initialized; automated processing is blocked.",
      updatedAt: tenant.createdAt.toISOString(),
    };
  }

  async setPause(
    tenantId: string,
    membershipId: string,
    paused: boolean,
    reason: string | null,
    now: Date,
  ): Promise<SystemStatusDto> {
    return this.prisma.$transaction(async (transaction) => {
      const inserted = await transaction.systemControl.createMany({
        data: [{
          tenantId,
          state: "paused",
          sendingPaused: true,
          pauseReason: "System controls are not initialized; automated processing is blocked.",
        }],
        skipDuplicates: true,
      });
      const locked = await transaction.$queryRaw<Array<{
        state: "running" | "paused" | "error";
        sendingPaused: boolean;
        pauseReason: string | null;
      }>>`
        SELECT "state"::text AS "state", "sendingPaused", "pauseReason"
        FROM "SystemControl"
        WHERE "tenantId" = ${tenantId}::uuid
        FOR UPDATE
      `;
      const before = locked[0];
      if (!before) throw new HttpError(404, "System status not found.");
      if (before.state === "error") {
        throw new HttpError(409, "System is in an error state; resolve it before changing controls.");
      }

      const nextState = paused ? "paused" : "running";
      const nextReason = paused ? reason : null;
      const updated = await transaction.systemControl.updateMany({
        where: {
          tenantId,
          state: before.state,
          sendingPaused: before.sendingPaused,
        },
        data: {
          state: nextState,
          sendingPaused: paused,
          pauseReason: nextReason,
          updatedByMembershipId: membershipId,
        },
      });
      if (updated.count !== 1) {
        throw new HttpError(409, "System status changed concurrently; retry the request.");
      }

      const control = await transaction.systemControl.findUnique({
        where: { tenantId },
        select: { state: true, sendingPaused: true, pauseReason: true, updatedAt: true },
      });
      if (!control) throw new HttpError(404, "System status not found.");

      await transaction.auditLog.create({
        data: {
          tenantId,
          actorType: "user",
          actorMembershipId: membershipId,
          event: paused ? "system.sending_paused" : "system.sending_resumed",
          outcome: "Updated",
          source: "user",
          beforeMetadata: inserted.count === 1
            ? { state: "uninitialized", sendingPaused: true }
            : { state: before.state, sendingPaused: before.sendingPaused, pauseReason: before.pauseReason },
          afterMetadata: {
            state: control.state,
            sendingPaused: control.sendingPaused,
            pauseReason: control.pauseReason,
          },
          timestamp: now,
        },
      });

      return {
        state: control.state,
        sendingPaused: control.sendingPaused,
        pauseReason: control.pauseReason,
        updatedAt: control.updatedAt.toISOString(),
      };
    });
  }
}
