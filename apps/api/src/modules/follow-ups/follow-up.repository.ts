import { Prisma, type PrismaClient } from "../../generated/prisma/client.ts";
import { HttpError } from "../../errors/http-error.ts";
import { cancelPendingFollowUps } from "./follow-up-cancellation.repository.ts";
import {
  followUpSequenceSchema,
} from "./follow-up.validation.ts";
import type {
  FollowUpActor,
  FollowUpPage,
  FollowUpRecord,
  FollowUpRepository,
  FollowUpSequenceInput,
  FollowUpSequenceRecord,
} from "./follow-up.types.ts";

const sequenceSelect = {
  id: true,
  tenantId: true,
  name: true,
  description: true,
  active: true,
  version: true,
  maxFollowUps: true,
  steps: true,
  conditions: true,
  businessHours: true,
  timeZoneOverride: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.FollowUpSequenceSelect;

const followUpSelect = {
  id: true,
  conversationId: true,
  leadId: true,
  sequenceId: true,
  sequenceStep: true,
  status: true,
  scheduledFor: true,
  draftVersionId: true,
  outboundMessageId: true,
  attemptCount: true,
  cancellationReason: true,
  cancelledAt: true,
  sentAt: true,
  createdAt: true,
} satisfies Prisma.FollowUpSelect;

interface SequenceRow extends Prisma.FollowUpSequenceGetPayload<{ select: typeof sequenceSelect }> {}
interface FollowUpRow extends Prisma.FollowUpGetPayload<{ select: typeof followUpSelect }> {}

function sequenceRecord(row: SequenceRow): FollowUpSequenceRecord {
  const parsed = followUpSequenceSchema.safeParse({
    name: row.name,
    description: row.description ?? undefined,
    maxFollowUps: row.maxFollowUps,
    steps: row.steps,
    conditions: row.conditions ?? undefined,
    businessHours: row.businessHours ?? undefined,
    timeZoneOverride: row.timeZoneOverride ?? undefined,
  });
  if (!parsed.success) throw new Error("Persisted follow-up sequence configuration is invalid.");
  return {
    ...parsed.data,
    id: row.id,
    tenantId: row.tenantId,
    active: row.active,
    version: row.version,
    timeZoneOverride: row.timeZoneOverride,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function followUpRecord(row: FollowUpRow): FollowUpRecord {
  return {
    id: row.id,
    conversationId: row.conversationId,
    leadId: row.leadId,
    sequenceId: row.sequenceId,
    sequenceStep: row.sequenceStep,
    status: row.status,
    scheduledFor: row.scheduledFor,
    draftVersionId: row.draftVersionId,
    outboundMessageId: row.outboundMessageId,
    attemptCount: row.attemptCount,
    cancellationReason: row.cancellationReason,
    cancelledAt: row.cancelledAt,
    sentAt: row.sentAt,
    createdAt: row.createdAt,
  };
}

function jsonValue(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

async function ensureActiveActor(
  transaction: Prisma.TransactionClient,
  actor: FollowUpActor,
): Promise<boolean> {
  const [tenant, membership] = await Promise.all([
    transaction.tenant.findFirst({
      where: { id: actor.tenantId, status: "active" },
      select: { id: true },
    }),
    transaction.membership.findFirst({
      where: {
        id: actor.membershipId,
        tenantId: actor.tenantId,
        userId: actor.userId,
        status: "active",
      },
      select: { id: true },
    }),
  ]);
  return Boolean(tenant && membership);
}

async function audit(
  transaction: Prisma.TransactionClient,
  input: {
    actor: FollowUpActor;
    event: string;
    details: string;
    now: Date;
    sequenceId?: string;
    followUpId?: string;
    conversationId?: string;
    metadata?: Prisma.InputJsonObject;
  },
): Promise<void> {
  await transaction.auditLog.create({
    data: {
      tenantId: input.actor.tenantId,
      actorType: "user",
      actorMembershipId: input.actor.membershipId,
      ...(input.conversationId ? { conversationId: input.conversationId } : {}),
      event: input.event,
      outcome: "Updated",
      source: "user",
      details: input.details,
      afterMetadata: {
        ...(input.sequenceId ? { sequenceId: input.sequenceId } : {}),
        ...(input.followUpId ? { followUpId: input.followUpId } : {}),
        ...(input.metadata ?? {}),
      },
      timestamp: input.now,
    },
  });
}

export class PrismaFollowUpRepository implements FollowUpRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async updateTenantTimeZone(
    actor: FollowUpActor,
    timeZone: string,
    now: Date,
  ): Promise<string> {
    return this.prisma.$transaction(async (transaction) => {
      if (!(await ensureActiveActor(transaction, actor))) {
        throw new HttpError(403, "An active tenant membership is required.");
      }
      await transaction.tenant.update({
        where: { id: actor.tenantId },
        data: { defaultTimeZone: timeZone, updatedAt: now },
      });
      await audit(transaction, {
        actor,
        event: "followup.tenant.time_zone.updated",
        details: "Tenant default time zone updated.",
        metadata: { defaultTimeZone: timeZone },
        now,
      });
      return timeZone;
    });
  }

  async createSequence(
    actor: FollowUpActor,
    input: FollowUpSequenceInput,
    now: Date,
  ): Promise<FollowUpSequenceRecord> {
    return this.prisma.$transaction(async (transaction) => {
      if (!(await ensureActiveActor(transaction, actor))) {
        throw new HttpError(403, "An active tenant membership is required.");
      }
      const sequence = await transaction.followUpSequence.create({
        data: {
          tenantId: actor.tenantId,
          createdByMembershipId: actor.membershipId,
          name: input.name,
          description: input.description ?? null,
          maxFollowUps: input.maxFollowUps,
          steps: jsonValue(input.steps),
          conditions: input.conditions ? jsonValue(input.conditions) : Prisma.JsonNull,
          businessHours: input.businessHours ? jsonValue(input.businessHours) : Prisma.JsonNull,
          timeZoneOverride: input.timeZoneOverride ?? null,
          createdAt: now,
          updatedAt: now,
        },
        select: sequenceSelect,
      });
      await audit(transaction, {
        actor,
        event: "followup.sequence.created",
        details: "Follow-up sequence created.",
        sequenceId: sequence.id,
        metadata: { version: sequence.version, maxFollowUps: sequence.maxFollowUps },
        now,
      });
      return sequenceRecord(sequence);
    });
  }

  async listSequences(
    tenantId: string,
    page: number,
    limit: number,
  ): Promise<FollowUpPage<FollowUpSequenceRecord>> {
    const where = { tenantId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.followUpSequence.findMany({
        where,
        select: sequenceSelect,
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.followUpSequence.count({ where }),
    ]);
    return {
      items: rows.map(sequenceRecord),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  async getSequence(tenantId: string, sequenceId: string): Promise<FollowUpSequenceRecord | null> {
    const row = await this.prisma.followUpSequence.findFirst({
      where: { id: sequenceId, tenantId },
      select: sequenceSelect,
    });
    return row ? sequenceRecord(row) : null;
  }

  async updateSequence(
    actor: FollowUpActor,
    sequenceId: string,
    input: FollowUpSequenceInput,
    now: Date,
  ): Promise<FollowUpSequenceRecord | null> {
    return this.prisma.$transaction(async (transaction) => {
      if (!(await ensureActiveActor(transaction, actor))) {
        throw new HttpError(403, "An active tenant membership is required.");
      }
      const current = await transaction.followUpSequence.findFirst({
        where: { id: sequenceId, tenantId: actor.tenantId },
        select: { id: true, version: true },
      });
      if (!current) return null;
      const sequence = await transaction.followUpSequence.update({
        where: { tenantId_id: { tenantId: actor.tenantId, id: sequenceId } },
        data: {
          name: input.name,
          description: input.description ?? null,
          maxFollowUps: input.maxFollowUps,
          steps: jsonValue(input.steps),
          conditions: input.conditions ? jsonValue(input.conditions) : Prisma.JsonNull,
          businessHours: input.businessHours ? jsonValue(input.businessHours) : Prisma.JsonNull,
          timeZoneOverride: input.timeZoneOverride ?? null,
          version: { increment: 1 },
          updatedAt: now,
        },
        select: sequenceSelect,
      });
      await cancelSequenceJobs(transaction, actor.tenantId, sequenceId, now, "sequence_updated");
      await audit(transaction, {
        actor,
        event: "followup.sequence.updated",
        details: "Follow-up sequence updated; pending jobs from the previous version were cancelled.",
        sequenceId,
        metadata: { previousVersion: current.version, version: sequence.version },
        now,
      });
      return sequenceRecord(sequence);
    });
  }

  async setSequenceActive(
    actor: FollowUpActor,
    sequenceId: string,
    active: boolean,
    now: Date,
  ): Promise<FollowUpSequenceRecord | null> {
    return this.prisma.$transaction(async (transaction) => {
      if (!(await ensureActiveActor(transaction, actor))) {
        throw new HttpError(403, "An active tenant membership is required.");
      }
      const current = await transaction.followUpSequence.findFirst({
        where: { id: sequenceId, tenantId: actor.tenantId },
        select: { id: true, active: true },
      });
      if (!current) return null;
      if (current.active === active) {
        if (!active) {
          await cancelSequenceJobs(transaction, actor.tenantId, sequenceId, now, "sequence_deactivated");
        }
        return sequenceRecord(await transaction.followUpSequence.findFirstOrThrow({
          where: { id: sequenceId, tenantId: actor.tenantId },
          select: sequenceSelect,
        }));
      }
      if (active) {
        await transaction.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${actor.tenantId}::uuid FOR UPDATE`;
        const otherActive = await transaction.followUpSequence.findFirst({
          where: { tenantId: actor.tenantId, active: true, id: { not: sequenceId } },
          select: { id: true },
        });
        if (otherActive) throw new HttpError(409, "Only one follow-up sequence may be active per tenant.");
      }
      const sequence = await transaction.followUpSequence.update({
        where: { tenantId_id: { tenantId: actor.tenantId, id: sequenceId } },
        data: { active, version: { increment: 1 }, updatedAt: now },
        select: sequenceSelect,
      });
      if (!active) {
        await cancelSequenceJobs(transaction, actor.tenantId, sequenceId, now, "sequence_deactivated");
      }
      await audit(transaction, {
        actor,
        event: active ? "followup.sequence.activated" : "followup.sequence.deactivated",
        details: active ? "Follow-up sequence activated." : "Follow-up sequence deactivated.",
        sequenceId,
        metadata: { active, version: sequence.version },
        now,
      });
      return sequenceRecord(sequence);
    });
  }

  async deleteSequence(actor: FollowUpActor, sequenceId: string, now: Date): Promise<boolean> {
    const sequence = await this.setSequenceActive(actor, sequenceId, false, now);
    return sequence !== null;
  }

  async listFollowUps(
    tenantId: string,
    query: { page: number; limit: number; status?: FollowUpRecord["status"]; conversationId?: string },
  ): Promise<FollowUpPage<FollowUpRecord>> {
    const where: Prisma.FollowUpWhereInput = {
      tenantId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.conversationId ? { conversationId: query.conversationId } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.followUp.findMany({
        where,
        select: followUpSelect,
        orderBy: [{ scheduledFor: "asc" }, { id: "asc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.followUp.count({ where }),
    ]);
    return pageResult(rows, total, query.page, query.limit);
  }

  async listConversationFollowUps(
    tenantId: string,
    conversationId: string,
    page: number,
    limit: number,
  ): Promise<FollowUpPage<FollowUpRecord>> {
    const where = { tenantId, conversationId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.followUp.findMany({
        where,
        select: followUpSelect,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.followUp.count({ where }),
    ]);
    return pageResult(rows, total, page, limit);
  }

  async listHistory(
    tenantId: string,
    page: number,
    limit: number,
  ): Promise<FollowUpPage<FollowUpRecord>> {
    const where: Prisma.FollowUpWhereInput = {
      tenantId,
      status: { in: ["sent", "cancelled", "failed", "suppressed", "submission_unknown"] },
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.followUp.findMany({
        where,
        select: followUpSelect,
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.followUp.count({ where }),
    ]);
    return pageResult(rows, total, page, limit);
  }

  async cancel(actor: FollowUpActor, followUpId: string, now: Date): Promise<FollowUpRecord | null> {
    return this.prisma.$transaction(async (transaction) => {
      if (!(await ensureActiveActor(transaction, actor))) {
        throw new HttpError(403, "An active tenant membership is required.");
      }
      const row = await transaction.followUp.findFirst({
        where: { id: followUpId, tenantId: actor.tenantId },
        select: {
          id: true,
          conversationId: true,
          status: true,
          scheduledFor: true,
          outboundMessageId: true,
        },
      });
      if (!row) return null;
      if (!["scheduled", "queued", "processing", "awaiting_approval", "retry_pending"].includes(row.status)) {
        throw new HttpError(409, "Follow-up is no longer cancellable.");
      }
      const cancelled = await cancelJob(
        transaction,
        actor.tenantId,
        row.id,
        row.status,
        row.scheduledFor,
        now,
        "user_cancelled",
      );
      if (cancelled !== 1) {
        const latest = await transaction.followUp.findFirst({
          where: { id: followUpId, tenantId: actor.tenantId },
          select: { id: true },
        });
        if (!latest) return null;
        throw new HttpError(409, "Follow-up changed while it was being cancelled.");
      }
      if (row.outboundMessageId) {
        const approvalUpdate = await transaction.approvalRequest.updateMany({
          where: { outboundMessageId: row.outboundMessageId, tenantId: actor.tenantId, status: "pending" },
          data: { status: "cancelled", decidedAt: now },
        });
        if (approvalUpdate.count === 0) {
          const pendingApproval = await transaction.approvalRequest.findFirst({
            where: {
              outboundMessageId: row.outboundMessageId,
              tenantId: actor.tenantId,
              status: "pending",
            },
            select: { id: true },
          });
          if (pendingApproval) {
            throw new HttpError(409, "Follow-up approval changed while it was being cancelled.");
          }
        }
        const outboundUpdate = await transaction.outboundMessage.updateMany({
          where: { id: row.outboundMessageId, tenantId: actor.tenantId, status: { in: ["draft", "pending_approval", "approved"] } },
          data: { status: "cancelled", cancelledAt: now },
        });
        if (outboundUpdate.count === 0) {
          const sendingOutbound = await transaction.outboundMessage.findFirst({
            where: {
              id: row.outboundMessageId,
              tenantId: actor.tenantId,
              status: { in: ["sending", "provider_submitted", "delivered"] },
            },
            select: { id: true },
          });
          if (sendingOutbound) {
            throw new HttpError(409, "The follow-up outbound message can no longer be cancelled.");
          }
        }
      }
      await audit(transaction, {
        actor,
        event: "followup.cancelled",
        details: "Follow-up cancelled by an authorized user.",
        followUpId: row.id,
        conversationId: row.conversationId,
        now,
      });
      return followUpRecord(await transaction.followUp.findFirstOrThrow({
        where: { id: followUpId, tenantId: actor.tenantId },
        select: followUpSelect,
      }));
    });
  }

  async reschedule(
    actor: FollowUpActor,
    followUpId: string,
    scheduledFor: Date,
    now: Date,
  ): Promise<FollowUpRecord | null> {
    return this.prisma.$transaction(async (transaction) => {
      if (!(await ensureActiveActor(transaction, actor))) {
        throw new HttpError(403, "An active tenant membership is required.");
      }
      const current = await transaction.followUp.findFirst({
        where: {
          id: followUpId,
          tenantId: actor.tenantId,
        },
        select: {
          id: true,
          conversationId: true,
          status: true,
          scheduledFor: true,
        },
      });
      if (!current) return null;
      if (!["scheduled", "retry_pending"].includes(current.status)) {
        throw new HttpError(409, "Follow-up is no longer reschedulable.");
      }
      const rescheduled = await transaction.followUp.updateMany({
        where: {
          id: followUpId,
          tenantId: actor.tenantId,
          status: current.status,
          scheduledFor: current.scheduledFor,
        },
        data: {
          scheduledFor,
          leaseOwner: null,
          leaseUntil: null,
          updatedAt: now,
        },
      });
      if (rescheduled.count !== 1) {
        const latest = await transaction.followUp.findFirst({
          where: { id: followUpId, tenantId: actor.tenantId },
          select: { id: true },
        });
        if (!latest) return null;
        throw new HttpError(409, "Follow-up changed while it was being rescheduled.");
      }
      await audit(transaction, {
        actor,
        event: "followup.rescheduled",
        details: "Follow-up execution time updated.",
        followUpId,
        conversationId: current.conversationId,
        metadata: { scheduledFor: scheduledFor.toISOString() },
        now,
      });
      return followUpRecord(await transaction.followUp.findFirstOrThrow({
        where: { id: followUpId, tenantId: actor.tenantId },
        select: followUpSelect,
      }));
    });
  }
}

function pageResult(
  rows: FollowUpRow[],
  total: number,
  page: number,
  limit: number,
): FollowUpPage<FollowUpRecord> {
  return {
    items: rows.map(followUpRecord),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

async function cancelJob(
  transaction: Prisma.TransactionClient,
  tenantId: string,
  followUpId: string,
  expectedStatus: FollowUpRecord["status"],
  expectedScheduledFor: Date,
  now: Date,
  reason: string,
): Promise<number> {
  const updated = await transaction.followUp.updateMany({
    where: {
      id: followUpId,
      tenantId,
      status: expectedStatus,
      scheduledFor: expectedScheduledFor,
    },
    data: {
      status: "cancelled",
      cancellationReason: reason,
      cancelledAt: now,
      leaseOwner: null,
      leaseUntil: null,
      updatedAt: now,
    },
  });
  return updated.count;
}

async function cancelSequenceJobs(
  transaction: Prisma.TransactionClient,
  tenantId: string,
  sequenceId: string,
  now: Date,
  reason: string,
): Promise<void> {
  await cancelPendingFollowUps(transaction, tenantId, now, reason, { sequenceId });
}

