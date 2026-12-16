import { randomUUID } from "node:crypto";
import {
  Prisma,
  type PrismaClient,
} from "../../generated/prisma/client.ts";
import type {
  AutomationEvent,
  AutomationRuleDecision,
  AutomationRuleRecord,
  AutomationTrigger,
  ClaimedAutomationEvent,
  RulesExecutionRepository,
} from "./rules.execution.types.ts";
import { executeAutomationAction } from "./rules.execution.actions.ts";

const LEASE_MILLISECONDS = 30_000;
const MAX_ATTEMPTS = 5;
const MAX_BACKOFF_MILLISECONDS = 60_000;

interface ClaimedOutboxRow {
  id: string;
  tenantId: string;
  triggerType: "inbound_message_received" | "ai_intelligence_completed";
  sourceEventId: string;
  payload: unknown;
  attempts: number;
}

interface ExpiredOutboxRow {
  id: string;
  tenantId: string;
  sourceEventId: string;
}

interface LockedRow {
  id: string;
}

interface LockedControlRow {
  state: string;
  sendingPaused: boolean;
}

interface LockedTenantRow {
  id: string;
  status: string;
}

function publicTriggerType(
  triggerType: ClaimedOutboxRow["triggerType"],
): AutomationTrigger {
  return triggerType === "inbound_message_received"
    ? "inbound_message.received"
    : "ai_intelligence.completed";
}

function executionStatusIsFinal(status: string): boolean {
  return status === "succeeded" ||
    status === "skipped" ||
    status === "blocked";
}

export class AutomationLeaseLostError extends Error {
  constructor() {
    super("Automation event lease is no longer owned by this worker.");
    this.name = "AutomationLeaseLostError";
  }
}

export class PrismaRulesExecutionRepository implements RulesExecutionRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async claimNextEvent(
    workerId: string,
    now: Date,
  ): Promise<ClaimedAutomationEvent | null> {
    return this.prisma.$transaction(async (transaction) => {
      const expiredBefore = new Date(now.getTime() - LEASE_MILLISECONDS);
      const expiredCandidates = await transaction.$queryRaw<ExpiredOutboxRow[]>`
        SELECT "id", "tenantId", "sourceEventId"
        FROM "AutomationEventOutbox"
        WHERE "attempts" >= ${MAX_ATTEMPTS}
          AND (
            ("status" = 'pending' AND "availableAt" <= ${now})
            OR ("status" = 'processing' AND "lockedAt" <= ${expiredBefore})
          )
        ORDER BY "availableAt" ASC, "createdAt" ASC, "id" ASC
          LIMIT 1
      `;
      for (const candidate of expiredCandidates) {
        const tenant = await transaction.$queryRaw<LockedTenantRow[]>`
          SELECT "id", "status"::text AS "status"
          FROM "Tenant"
          WHERE "id" = ${candidate.tenantId}::uuid
          FOR SHARE
        `;
        if (tenant.length !== 1) continue;
        const locked = await transaction.$queryRaw<LockedRow[]>`
          SELECT "id"
          FROM "AutomationEventOutbox"
          WHERE "id" = ${candidate.id}::uuid
            AND "tenantId" = ${candidate.tenantId}::uuid
            AND "attempts" >= ${MAX_ATTEMPTS}
            AND (
              ("status" = 'pending' AND "availableAt" <= ${now})
              OR ("status" = 'processing' AND "lockedAt" <= ${expiredBefore})
            )
          FOR UPDATE SKIP LOCKED
        `;
        if (locked.length !== 1) continue;
        const updated = await transaction.automationEventOutbox.updateMany({
          where: {
            id: candidate.id,
            tenantId: candidate.tenantId,
            attempts: { gte: MAX_ATTEMPTS },
            OR: [
              { status: "pending", availableAt: { lte: now } },
              { status: "processing", lockedAt: { lte: expiredBefore } },
            ],
          },
          data: {
            status: "failed",
            lockedAt: null,
            lockedBy: null,
            completedAt: now,
            safeErrorCode: "automation_attempts_exhausted",
            updatedAt: now,
          },
        });
        if (updated.count !== 1) continue;
        await transaction.auditLog.create({
          data: {
            tenantId: candidate.tenantId,
            actorType: "worker",
            actorExternalId: "rules-execution-engine",
            event: "automation.event.failed",
            outcome: "Failed",
            source: "worker",
            details: "Automation event exhausted its processing attempts.",
            correlationId: candidate.sourceEventId,
            afterMetadata: {
              outboxEventId: candidate.id,
              safeErrorCode: "automation_attempts_exhausted",
            },
            timestamp: now,
          },
        });
      }

      const claimed = await transaction.$queryRaw<ClaimedOutboxRow[]>`
        WITH candidate AS (
          SELECT "id"
          FROM "AutomationEventOutbox"
          WHERE "attempts" < ${MAX_ATTEMPTS}
            AND (
              ("status" = 'pending' AND "availableAt" <= ${now})
              OR ("status" = 'processing' AND "lockedAt" <= ${expiredBefore})
            )
          ORDER BY "availableAt" ASC, "createdAt" ASC, "id" ASC
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        )
        UPDATE "AutomationEventOutbox" AS event
        SET "status" = 'processing',
            "attempts" = event."attempts" + 1,
            "lockedAt" = ${now},
            "lockedBy" = ${workerId},
            "updatedAt" = ${now}
        FROM candidate
        WHERE event."id" = candidate."id"
        RETURNING event."id", event."tenantId", event."triggerType",
          event."sourceEventId", event."payload", event."attempts"
      `;
      const event = claimed[0];
      return event
        ? {
            ...event,
            triggerType: publicTriggerType(event.triggerType),
            workerId,
          }
        : null;
    });
  }

  async listActiveRules(
    tenantId: string,
    triggerType: AutomationTrigger,
  ): Promise<AutomationRuleRecord[]> {
    const rules = await this.prisma.automationRule.findMany({
      where: {
        tenantId,
        triggerType,
        status: "active",
      },
      orderBy: [{ id: "asc" }],
      select: {
        id: true,
        tenantId: true,
        name: true,
        status: true,
        triggerType: true,
        conditions: true,
        actions: true,
        version: true,
        updatedAt: true,
      },
    });
    return rules;
  }

  async recordRuleDecision(input: {
    claim: ClaimedAutomationEvent;
    event: AutomationEvent;
    rule: AutomationRuleRecord;
    decision: AutomationRuleDecision;
    now: Date;
  }): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      await this.lockTenant(transaction, input.claim.tenantId);
      await this.assertClaim(transaction, input.claim);
      const currentRule = await this.lockRule(
        transaction,
        input.rule.tenantId,
        input.rule.id,
      );
      if (!currentRule) return;
      const stale = currentRule.status !== "active" ||
        currentRule.version !== input.rule.version ||
        currentRule.updatedAt.getTime() !== input.rule.updatedAt.getTime() ||
        currentRule.triggerType !== input.event.type;
      const status = stale ? "blocked" : input.decision.status;
      const safeErrorCode = stale
        ? "automation_rule_changed"
        : input.decision.safeErrorCode;
      const execution = await this.saveExecution(transaction, {
        claim: input.claim,
        rule: input.rule,
        status,
        safeErrorCode,
        resultMetadata: null,
        now: input.now,
      });
      if (execution) {
        await this.writeExecutionAudit(transaction, {
          claim: input.claim,
          rule: input.rule,
          executionId: execution.id,
          status,
          safeErrorCode,
          now: input.now,
          conversationId: null,
        });
      }
    });
  }

  async executeRule(input: {
    claim: ClaimedAutomationEvent;
    event: AutomationEvent;
    rule: AutomationRuleRecord;
    action: { type: "create_review_alert" };
    now: Date;
  }): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      const tenant = await this.lockTenant(transaction, input.claim.tenantId);
      await this.assertClaim(transaction, input.claim);
      const currentRule = await this.lockRule(
        transaction,
        input.rule.tenantId,
        input.rule.id,
      );
      if (!currentRule) return;

      const existing = await transaction.automationRuleExecution.findUnique({
        where: {
          tenantId_automationRuleId_outboxEventId: {
            tenantId: input.claim.tenantId,
            automationRuleId: input.rule.id,
            outboxEventId: input.claim.id,
          },
        },
      });
      if (
        existing &&
        (executionStatusIsFinal(existing.status) ||
          existing.attempts >= MAX_ATTEMPTS)
      ) {
        return;
      }
      if (
        existing?.ruleVersion !== undefined &&
        existing.ruleVersion !== input.rule.version
      ) {
        await this.writeRuleOutcome(transaction, {
          claim: input.claim,
          rule: input.rule,
          status: "blocked",
          safeErrorCode: "automation_rule_version_changed",
          resultMetadata: null,
          now: input.now,
          conversationId: null,
        });
        return;
      }

      const stale = currentRule.status !== "active" ||
        currentRule.version !== input.rule.version ||
        currentRule.updatedAt.getTime() !== input.rule.updatedAt.getTime() ||
        currentRule.triggerType !== input.event.type;
      if (stale) {
        await this.writeRuleOutcome(transaction, {
          claim: input.claim,
          rule: input.rule,
          status: "blocked",
          safeErrorCode: "automation_rule_changed",
          resultMetadata: null,
          now: input.now,
          conversationId: null,
        });
        return;
      }

      if (tenant.status !== "active") {
        await this.writeRuleOutcome(transaction, {
          claim: input.claim,
          rule: input.rule,
          status: "blocked",
          safeErrorCode: "automation_tenant_inactive",
          resultMetadata: null,
          now: input.now,
          conversationId: null,
        });
        return;
      }

      const controls = await transaction.$queryRaw<LockedControlRow[]>`
        SELECT "state"::text AS "state", "sendingPaused"
        FROM "SystemControl"
        WHERE "tenantId" = ${input.claim.tenantId}::uuid
        FOR SHARE
      `;
      const control = controls[0];
      if (!control || control.state !== "running" || control.sendingPaused) {
        await this.writeRuleOutcome(transaction, {
          claim: input.claim,
          rule: input.rule,
          status: "blocked",
          safeErrorCode: "automation_tenant_paused",
          resultMetadata: null,
          now: input.now,
          conversationId: null,
        });
        return;
      }

      const result = await executeAutomationAction(transaction, {
        tenantId: input.claim.tenantId,
        event: input.event,
        action: input.action,
        now: input.now,
      });
      await this.writeRuleOutcome(transaction, {
        claim: input.claim,
        rule: input.rule,
        status: result.status,
        safeErrorCode: result.safeErrorCode,
        resultMetadata: result.resultMetadata,
        now: input.now,
        conversationId: result.conversationId,
      });
    });
  }

  async recordRuleFailure(input: {
    claim: ClaimedAutomationEvent;
    event: AutomationEvent;
    rule: AutomationRuleRecord;
    safeErrorCode: string;
    now: Date;
  }): Promise<boolean> {
    return this.prisma.$transaction(async (transaction) => {
      await this.lockTenant(transaction, input.claim.tenantId);
      await this.assertClaim(transaction, input.claim);
      const currentRule = await this.lockRule(
        transaction,
        input.rule.tenantId,
        input.rule.id,
      );
      if (!currentRule) return false;

      const existing = await transaction.automationRuleExecution.findUnique({
        where: {
          tenantId_automationRuleId_outboxEventId: {
            tenantId: input.claim.tenantId,
            automationRuleId: input.rule.id,
            outboxEventId: input.claim.id,
          },
        },
      });
      if (
        existing &&
        (executionStatusIsFinal(existing.status) ||
          existing.attempts >= MAX_ATTEMPTS)
      ) {
        return false;
      }

      const execution = await this.writeRuleOutcome(transaction, {
        claim: input.claim,
        rule: input.rule,
        status: currentRule.status === "active" &&
            currentRule.version === input.rule.version &&
            currentRule.updatedAt.getTime() === input.rule.updatedAt.getTime() &&
            currentRule.triggerType === input.event.type
          ? "failed"
          : "blocked",
        safeErrorCode: currentRule.status === "active" &&
            currentRule.version === input.rule.version &&
            currentRule.updatedAt.getTime() === input.rule.updatedAt.getTime() &&
            currentRule.triggerType === input.event.type
          ? input.safeErrorCode
          : "automation_rule_changed",
        resultMetadata: null,
        now: input.now,
        conversationId: null,
      });
      if (!execution) return false;
      return execution.status === "failed" &&
        execution.attempts < MAX_ATTEMPTS;
    });
  }

  async completeEvent(
    claim: ClaimedAutomationEvent,
    now: Date,
  ): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      await this.lockTenant(transaction, claim.tenantId);
      await this.assertClaim(transaction, claim);
      const updated = await transaction.automationEventOutbox.updateMany({
        where: {
          id: claim.id,
          tenantId: claim.tenantId,
          status: "processing",
          lockedBy: claim.workerId,
        },
        data: {
          status: "completed",
          completedAt: now,
          lockedAt: null,
          lockedBy: null,
          safeErrorCode: null,
          updatedAt: now,
        },
      });
      if (updated.count !== 1) throw new AutomationLeaseLostError();
    });
  }

  async retryEvent(
    claim: ClaimedAutomationEvent,
    safeErrorCode: string,
    now: Date,
  ): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      await this.lockTenant(transaction, claim.tenantId);
      await this.assertClaim(transaction, claim);
      const exhausted = claim.attempts >= MAX_ATTEMPTS;
      const delay = Math.min(
        MAX_BACKOFF_MILLISECONDS,
        1_000 * 2 ** Math.max(0, claim.attempts - 1),
      );
      const updated = await transaction.automationEventOutbox.updateMany({
        where: {
          id: claim.id,
          tenantId: claim.tenantId,
          status: "processing",
          lockedBy: claim.workerId,
        },
        data: {
          status: exhausted ? "failed" : "pending",
          availableAt: exhausted ? now : new Date(now.getTime() + delay),
          completedAt: exhausted ? now : null,
          lockedAt: null,
          lockedBy: null,
          safeErrorCode,
          updatedAt: now,
        },
      });
      if (updated.count !== 1) throw new AutomationLeaseLostError();
      if (exhausted) {
        await transaction.auditLog.create({
          data: {
            tenantId: claim.tenantId,
            actorType: "worker",
            actorExternalId: "rules-execution-engine",
            event: "automation.event.failed",
            outcome: "Failed",
            source: "worker",
            details: "Automation event processing exhausted its retries.",
            correlationId: claim.sourceEventId,
            afterMetadata: {
              outboxEventId: claim.id,
              attempts: claim.attempts,
              safeErrorCode,
            },
            timestamp: now,
          },
        });
      }
    });
  }

  async failEvent(
    claim: ClaimedAutomationEvent,
    safeErrorCode: string,
    now: Date,
  ): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      await this.lockTenant(transaction, claim.tenantId);
      await this.assertClaim(transaction, claim);
      const updated = await transaction.automationEventOutbox.updateMany({
        where: {
          id: claim.id,
          tenantId: claim.tenantId,
          status: "processing",
          lockedBy: claim.workerId,
        },
        data: {
          status: "failed",
          completedAt: now,
          lockedAt: null,
          lockedBy: null,
          safeErrorCode,
          updatedAt: now,
        },
      });
      if (updated.count !== 1) throw new AutomationLeaseLostError();
      await transaction.auditLog.create({
        data: {
          tenantId: claim.tenantId,
          actorType: "worker",
          actorExternalId: "rules-execution-engine",
          event: "automation.event.failed",
          outcome: "Failed",
          source: "worker",
          details: "Automation event payload failed validation.",
          correlationId: claim.sourceEventId,
          afterMetadata: {
            outboxEventId: claim.id,
            safeErrorCode,
          },
          timestamp: now,
        },
      });
    });
  }

  private async assertClaim(
    transaction: Prisma.TransactionClient,
    claim: ClaimedAutomationEvent,
  ): Promise<void> {
    const rows = await transaction.$queryRaw<LockedRow[]>`
      SELECT "id"
      FROM "AutomationEventOutbox"
      WHERE "id" = ${claim.id}::uuid
        AND "tenantId" = ${claim.tenantId}::uuid
        AND "status" = 'processing'
        AND "lockedBy" = ${claim.workerId}
      FOR UPDATE
    `;
    if (rows.length !== 1) throw new AutomationLeaseLostError();
  }

  private async lockTenant(
    transaction: Prisma.TransactionClient,
    tenantId: string,
  ): Promise<LockedTenantRow> {
    const rows = await transaction.$queryRaw<LockedTenantRow[]>`
      SELECT "id", "status"::text AS "status"
      FROM "Tenant"
      WHERE "id" = ${tenantId}::uuid
      FOR SHARE
    `;
    const tenant = rows[0];
    if (!tenant) throw new AutomationLeaseLostError();
    return tenant;
  }

  private async lockRule(
    transaction: Prisma.TransactionClient,
    tenantId: string,
    ruleId: string,
  ): Promise<AutomationRuleRecord | null> {
    const rows = await transaction.$queryRaw<LockedRow[]>`
      SELECT "id"
      FROM "AutomationRule"
      WHERE "id" = ${ruleId}::uuid
        AND "tenantId" = ${tenantId}::uuid
      FOR SHARE
    `;
    if (rows.length !== 1) return null;
    return transaction.automationRule.findFirst({
      where: { id: ruleId, tenantId },
      select: {
        id: true,
        tenantId: true,
        name: true,
        status: true,
        triggerType: true,
        conditions: true,
        actions: true,
        version: true,
        updatedAt: true,
      },
    });
  }

  private async writeRuleOutcome(
    transaction: Prisma.TransactionClient,
    input: {
      claim: ClaimedAutomationEvent;
      rule: AutomationRuleRecord;
      status: "succeeded" | "skipped" | "blocked" | "failed";
      safeErrorCode: string | null;
      resultMetadata: Prisma.InputJsonObject | null;
      now: Date;
      conversationId: string | null;
    },
  ) {
    const execution = await this.saveExecution(transaction, input);
    if (execution) {
      await this.writeExecutionAudit(transaction, {
        claim: input.claim,
        rule: { ...input.rule, version: execution.ruleVersion },
        executionId: execution.id,
        status: input.status,
        safeErrorCode: input.safeErrorCode,
        now: input.now,
        conversationId: input.conversationId,
      });
    }
    return execution;
  }

  private async saveExecution(
    transaction: Prisma.TransactionClient,
    input: {
      claim: ClaimedAutomationEvent;
      rule: AutomationRuleRecord;
      status: "succeeded" | "skipped" | "blocked" | "failed";
      safeErrorCode: string | null;
      resultMetadata: Prisma.InputJsonObject | null;
      now: Date;
      conversationId?: string | null;
    },
  ) {
    const where = {
      tenantId_automationRuleId_outboxEventId: {
        tenantId: input.claim.tenantId,
        automationRuleId: input.rule.id,
        outboxEventId: input.claim.id,
      },
    };
    const existing = await transaction.automationRuleExecution.findUnique({
      where,
    });
    if (existing && executionStatusIsFinal(existing.status)) return null;
    if (existing && existing.attempts >= MAX_ATTEMPTS) return null;

    const attemptCount = (existing?.attempts ?? 0) + 1;
    const completedAt = input.now;
    if (existing) {
      return transaction.automationRuleExecution.update({
        where: { tenantId_id: { tenantId: input.claim.tenantId, id: existing.id } },
        data: {
          status: input.status,
          attempts: attemptCount,
          safeErrorCode: input.safeErrorCode,
          resultMetadata: input.resultMetadata ?? Prisma.DbNull,
          startedAt: existing.startedAt ?? input.now,
          completedAt,
          updatedAt: input.now,
        },
      });
    }
    return transaction.automationRuleExecution.create({
      data: {
        id: randomUUID(),
        tenantId: input.claim.tenantId,
        automationRuleId: input.rule.id,
        outboxEventId: input.claim.id,
        ruleVersion: input.rule.version,
        status: input.status,
        attempts: attemptCount,
        safeErrorCode: input.safeErrorCode,
        resultMetadata: input.resultMetadata ?? Prisma.DbNull,
        startedAt: input.now,
        completedAt,
        createdAt: input.now,
        updatedAt: input.now,
      },
    });
  }

  private async writeExecutionAudit(
    transaction: Prisma.TransactionClient,
    input: {
      claim: ClaimedAutomationEvent;
      rule: AutomationRuleRecord;
      executionId: string;
      status: "succeeded" | "skipped" | "blocked" | "failed";
      safeErrorCode: string | null;
      now: Date;
      conversationId: string | null;
    },
  ): Promise<void> {
    const auditOutcome = input.status === "succeeded"
      ? "Updated"
      : input.status === "failed"
        ? "Failed"
        : "Blocked";
    await transaction.auditLog.create({
      data: {
        tenantId: input.claim.tenantId,
        actorType: "worker",
        actorExternalId: "rules-execution-engine",
        conversationId: input.conversationId,
        event: `automation.rule.${input.status}`,
        ruleApplied: input.rule.id,
        outcome: auditOutcome,
        source: "worker",
        details: `Automation rule ${input.status}.`,
        correlationId: input.executionId,
        afterMetadata: {
          automationRuleId: input.rule.id,
          ruleVersion: input.rule.version,
          outboxEventId: input.claim.id,
          sourceEventId: input.claim.sourceEventId,
          triggerType: input.claim.triggerType,
          status: input.status,
          ...(input.safeErrorCode ? { safeErrorCode: input.safeErrorCode } : {}),
        },
        timestamp: input.now,
      },
    });
  }
}
