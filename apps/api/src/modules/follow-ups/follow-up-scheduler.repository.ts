import { Prisma } from "../../generated/prisma/client.ts";
import type { IntentCategory, LeadStatus } from "../../generated/prisma/client.ts";
import {
  followUpConditionsSchema,
  followUpSequenceSchema,
} from "./follow-up.validation.ts";
import type {
  FollowUpConditions,
  FollowUpSequenceRecord,
} from "./follow-up.types.ts";
import { followUpTimeZone, scheduleAtBusinessTime } from "./follow-up-scheduling.ts";

type FollowUpTransaction = Prisma.TransactionClient;

interface SequenceCandidate {
  id: string;
  tenantId: string;
  name: string;
  description: string | null;
  active: boolean;
  version: number;
  maxFollowUps: number;
  steps: Prisma.JsonValue;
  conditions: Prisma.JsonValue | null;
  businessHours: Prisma.JsonValue | null;
  timeZoneOverride: string | null;
  createdAt: Date;
  updatedAt: Date;
}

function parseSequence(row: SequenceCandidate): FollowUpSequenceRecord | null {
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

function matchesConditions(
  conditions: FollowUpConditions | undefined,
  conversation: { status: string; intent: IntentCategory },
  lead: { status: LeadStatus },
): boolean {
  if (
    conditions?.conversationStatuses?.length &&
    !conditions.conversationStatuses.includes(conversation.status as "open" | "needs_review")
  ) return false;
  if (conditions?.intents?.length && !conditions.intents.includes(conversation.intent)) return false;
  if (conditions?.leadStatuses?.length && !conditions.leadStatuses.includes(lead.status)) return false;
  return true;
}

export async function scheduleFollowUpAfterAcceptance(
  transaction: FollowUpTransaction,
  tenantId: string,
  outboundMessageId: string,
  now: Date,
): Promise<void> {
  const outboundReference = await transaction.outboundMessage.findFirst({
    where: {
      id: outboundMessageId,
      tenantId,
      status: { in: ["provider_submitted", "delivered"] },
    },
    select: { conversationId: true },
  });
  if (!outboundReference) return;
  const lockedConversation = await transaction.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM "Conversation"
    WHERE "id" = ${outboundReference.conversationId}::uuid
      AND "tenantId" = ${tenantId}::uuid
    FOR UPDATE
  `;
  if (lockedConversation.length !== 1) return;
  const outbound = await transaction.outboundMessage.findFirst({
    where: { id: outboundMessageId, tenantId },
    select: {
      id: true,
      conversationId: true,
      emailAccountId: true,
      recipientEmailNormalized: true,
      draftVersionId: true,
      submittedAt: true,
      status: true,
      conversation: { select: { leadId: true, status: true, intent: true, humanTakeover: true, lastInboundAt: true } },
      emailAccount: { select: { status: true } },
    },
  });
  if (
    !outbound ||
    !["provider_submitted", "delivered"].includes(outbound.status) ||
    !outbound.conversation.leadId ||
    outbound.conversation.status === "closed" ||
    outbound.conversation.humanTakeover ||
    outbound.emailAccount.status !== "connected"
  ) return;
  if (
    outbound.conversation.lastInboundAt &&
    outbound.submittedAt &&
    outbound.conversation.lastInboundAt > outbound.submittedAt
  ) return;

  const suppression = await transaction.suppressionEntry.findFirst({
    where: {
      tenantId,
      emailNormalized: outbound.recipientEmailNormalized,
      active: true,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    select: { id: true },
  });
  if (suppression) return;

  const parent = await transaction.followUp.findFirst({
    where: { tenantId, outboundMessageId: outbound.id },
    select: {
      id: true,
      sequenceId: true,
      sequenceStep: true,
      sequenceVersion: true,
      sequence: {
        select: {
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
        },
      },
    },
  });

  let sequence: FollowUpSequenceRecord | null = null;
  let stepNumber = 1;
  if (parent) {
    if (
      !parent.sequence ||
      !parent.sequence.active ||
      parent.sequence.id !== parent.sequenceId ||
      parent.sequence.version !== parent.sequenceVersion ||
      parent.sequenceStep === null
    ) return;
    sequence = parseSequence(parent.sequence);
    stepNumber = parent.sequenceStep + 1;
  } else {
    const pending = await transaction.followUp.findFirst({
      where: {
        tenantId,
        conversationId: outbound.conversationId,
        status: { in: ["scheduled", "queued", "processing", "awaiting_approval", "retry_pending", "sending"] },
      },
      select: { id: true },
    });
    if (pending) return;
    const activeSequences = await transaction.followUpSequence.findMany({
      where: { tenantId, active: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 2,
      select: {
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
      },
    });
    if (activeSequences.length !== 1) return;
    sequence = parseSequence(activeSequences[0]!);
  }
  if (!sequence || stepNumber > sequence.maxFollowUps || stepNumber > sequence.steps.length) return;

  const parsedConditions = sequence.conditions
    ? followUpConditionsSchema.safeParse(sequence.conditions)
    : null;
  if (parsedConditions && !parsedConditions.success) {
    throw new Error("Persisted follow-up conditions are invalid.");
  }
  const conditions = parsedConditions?.success ? parsedConditions.data : undefined;
  const conversation = await transaction.conversation.findFirst({
    where: { id: outbound.conversationId, tenantId },
    select: {
      status: true,
      intent: true,
      emailAccountId: true,
      humanTakeover: true,
      lead: { select: { id: true, status: true } },
      tenant: { select: { status: true, defaultTimeZone: true } },
    },
  });
  if (
    !conversation ||
    conversation.tenant.status !== "active" ||
    conversation.emailAccountId !== outbound.emailAccountId ||
    conversation.humanTakeover ||
    !conversation.lead ||
    !matchesConditions(conditions, conversation, conversation.lead)
  ) return;

  const tenantZone = conversation.tenant.defaultTimeZone;
  const timeZone = followUpTimeZone(tenantZone, sequence.timeZoneOverride);
  const delayMinutes = sequence.steps[stepNumber - 1]?.delayMinutes;
  if (!delayMinutes) return;
  const due = new Date(now.getTime() + delayMinutes * 60_000);
  const scheduledFor = scheduleAtBusinessTime(due, timeZone, sequence.businessHours);

  const followUpIdempotencyKey = `followup:${sequence.id}:${outbound.id}:${stepNumber}`;
  const followUp = await transaction.followUp.createMany({
    data: [{
      tenantId,
      conversationId: outbound.conversationId,
      leadId: conversation.lead.id,
      emailAccountId: outbound.emailAccountId,
      sourceOutboundMessageId: outbound.id,
      sequenceId: sequence.id,
      sequenceVersion: sequence.version,
      sequenceStep: stepNumber,
      status: "scheduled",
      scheduledFor,
      idempotencyKey: followUpIdempotencyKey,
      createdAt: now,
      updatedAt: now,
    }],
    skipDuplicates: true,
  });
  if (followUp.count !== 1) return;

  await transaction.auditLog.create({
    data: {
      tenantId,
      actorType: "worker",
      actorExternalId: "follow-up-scheduler",
      conversationId: outbound.conversationId,
      outboundMessageId: outbound.id,
      draftVersionId: outbound.draftVersionId,
      event: "followup.scheduled",
      outcome: "Updated",
      source: "worker",
      details: "A follow-up was scheduled after Gmail accepted the previous outbound message.",
      afterMetadata: {
        sequenceId: sequence.id,
        sequenceVersion: sequence.version,
        followUpNumber: stepNumber,
        scheduledFor: scheduledFor.toISOString(),
      },
      timestamp: now,
    },
  });
}
