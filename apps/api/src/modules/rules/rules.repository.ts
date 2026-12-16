import { Prisma, type PrismaClient } from "../../generated/prisma/client.ts";
import { HttpError } from "../../errors/http-error.ts";
import type {
  AgentRules,
  IntentRule,
  IntentRuleIntent,
  RulesActor,
  RulesFactSnapshot,
  RulesRepository,
  RulesSnapshot,
} from "./rules.types.ts";

const intentValues: IntentRuleIntent[] = [
  "interested",
  "meeting_request",
  "pricing_question",
  "faq",
  "objection",
  "not_now",
  "unsubscribe",
  "bounce",
  "wrong_person",
  "neutral",
  "angry_legal",
  "unknown",
];

const defaultIntentRules: IntentRule[] = [
  { intent: "interested", label: "Interested", description: "Lead shows positive interest or asks for next steps.", mode: "human_approval", locked: false },
  { intent: "meeting_request", label: "Meeting Request", description: "Lead asks to book time or a call/demo.", mode: "human_approval", locked: false },
  { intent: "pricing_question", label: "Pricing Question", description: "Lead asks about pricing, plans, or commercial terms.", mode: "human_approval", locked: false },
  { intent: "faq", label: "FAQ", description: "Lead asks a general product/process question.", mode: "human_approval", locked: false },
  { intent: "objection", label: "Objection", description: "Lead raises concern or pushback.", mode: "human_approval", locked: false },
  { intent: "not_now", label: "Not Now", description: "Lead is not ready right now.", mode: "human_approval", locked: false },
  { intent: "unsubscribe", label: "Unsubscribe", description: "Lead asks to stop contact.", mode: "human_approval", locked: false },
  { intent: "bounce", label: "Bounce", description: "Delivery failure / invalid address signal.", mode: "human_approval", locked: false },
  { intent: "wrong_person", label: "Wrong Person", description: "Contact is not the right person.", mode: "human_approval", locked: false },
  { intent: "neutral", label: "Neutral", description: "Neutral response that needs review.", mode: "human_approval", locked: false },
  {
    intent: "angry_legal",
    label: "Angry / Legal",
    description: "Hostile, legal, or compliance-risk message.",
    mode: "human_escalation_required",
    locked: true,
    reason: "Safety lock: legal/compliance risk requires human escalation. AI auto-send is never allowed.",
  },
  {
    intent: "unknown",
    label: "Unknown",
    description: "Intent cannot be classified confidently.",
    mode: "human_escalation_required",
    locked: true,
    reason: "Safety lock: unknown intent requires human review/escalation before any action.",
  },
];

interface KnowledgeFactRow {
  id: string;
  title: string;
  category: RulesFactSnapshot["category"];
  content: string;
  approved: boolean;
  approvalStatus: RulesFactSnapshot["approvalStatus"];
  currentVersion: number;
  updatedAt: Date;
}

interface LatestKnowledgeUpdateRow {
  latest: Date | null;
}

type RulesTransaction = Prisma.TransactionClient;

function enforceSafetyLocks(rule: IntentRule): IntentRule {
  if (rule.intent === "angry_legal") {
    return {
      ...rule,
      mode: "human_escalation_required",
      locked: true,
      reason: "Safety lock: legal/compliance risk requires human escalation. AI auto-send is never allowed.",
    };
  }
  if (rule.intent === "unknown") {
    return {
      ...rule,
      mode: "human_escalation_required",
      locked: true,
      reason: "Safety lock: unknown intent requires human review/escalation before any action.",
    };
  }
  return { ...rule, locked: false };
}

function latestUpdatedAt(
  tenantCreatedAt: Date,
  facts: RulesFactSnapshot[],
  storedIntentRules: Array<{ updatedAt: Date }>,
  latestKnowledgeUpdate: Date | null,
): string {
  const dates = [
    tenantCreatedAt,
    ...facts.map((fact) => new Date(fact.updatedAt)),
    ...storedIntentRules.map((rule) => rule.updatedAt),
    ...(latestKnowledgeUpdate ? [latestKnowledgeUpdate] : []),
  ];
  return new Date(Math.max(...dates.map((date) => date.getTime()))).toISOString();
}

export class PrismaRulesRepository implements RulesRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async getSnapshot(tenantId: string): Promise<RulesSnapshot> {
    return this.readSnapshot(this.prisma, tenantId);
  }

  async updateConfiguration(
    actor: RulesActor,
    intentRules: IntentRule[],
    expectedUpdatedAt: string,
    now: Date,
    applyKnowledge: (
      transaction: RulesTransaction,
      snapshot: RulesSnapshot,
      now: Date,
    ) => Promise<void>,
  ): Promise<AgentRules> {
    return this.prisma.$transaction(async (transaction) => {
      const tenantRows = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "Tenant"
        WHERE "id" = ${actor.tenantId}::uuid
          AND "status" = 'active'
        FOR UPDATE
      `;
      if (tenantRows.length !== 1) {
        throw new HttpError(403, "An active tenant membership is required.");
      }

      const memberships = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT m."id"
        FROM "Membership" AS m
        INNER JOIN "User" AS u ON u."id" = m."userId"
        WHERE m."id" = ${actor.membershipId}::uuid
          AND m."tenantId" = ${actor.tenantId}::uuid
          AND m."userId" = ${actor.userId}::uuid
          AND m."status" = 'active'
          AND u."status" = 'active'
        FOR SHARE OF m, u
      `;
      if (memberships.length !== 1) {
        throw new HttpError(403, "An active tenant membership is required.");
      }

      await transaction.$queryRaw`
        SELECT "id"
        FROM "IntentRule"
        WHERE "tenantId" = ${actor.tenantId}::uuid
        ORDER BY "intent"
        FOR UPDATE
      `;

      const snapshot = await this.readSnapshot(transaction, actor.tenantId);
      if (snapshot.rules.updatedAt !== expectedUpdatedAt) {
        throw new HttpError(409, "Agent rules changed; reload them before updating.");
      }

      const transactionTime = new Date(Math.max(
        now.getTime(),
        new Date(snapshot.rules.updatedAt).getTime() + 1,
      ));
      const normalizedRules = intentRules.map(enforceSafetyLocks);
      for (const rule of normalizedRules) {
        const current = await transaction.intentRule.findUnique({
          where: {
            tenantId_intent: {
              tenantId: actor.tenantId,
              intent: rule.intent,
            },
          },
          select: { id: true, version: true },
        });
        if (!current) {
          await transaction.intentRule.create({
            data: {
              tenantId: actor.tenantId,
              intent: rule.intent,
              label: rule.label,
              description: rule.description,
              mode: rule.mode,
              locked: rule.locked,
              reason: rule.reason ?? null,
              version: 1,
              updatedByMembershipId: actor.membershipId,
              createdAt: transactionTime,
              updatedAt: transactionTime,
            },
          });
          continue;
        }

        const updated = await transaction.intentRule.updateMany({
          where: {
            id: current.id,
            tenantId: actor.tenantId,
            intent: rule.intent,
            version: current.version,
          },
          data: {
            label: rule.label,
            description: rule.description,
            mode: rule.mode,
            locked: rule.locked,
            reason: rule.reason ?? null,
            version: { increment: 1 },
            updatedByMembershipId: actor.membershipId,
            updatedAt: transactionTime,
          },
        });
        if (updated.count !== 1) {
          throw new HttpError(409, "Intent rules changed; reload them before updating.");
        }
      }

      await applyKnowledge(transaction, snapshot, transactionTime);

      await transaction.auditLog.create({
        data: {
          tenantId: actor.tenantId,
          actorType: "user",
          actorMembershipId: actor.membershipId,
          event: "rules.intent_configuration.updated",
          outcome: "Updated",
          source: "user",
          details: "Tenant intent rules were updated.",
          afterMetadata: {
            intentCount: normalizedRules.length,
            lockedIntents: ["angry_legal", "unknown"],
          },
          timestamp: transactionTime,
        },
      });
      return (await this.readSnapshot(transaction, actor.tenantId)).rules;
    });
  }

  private async readSnapshot(
    client: PrismaClient | RulesTransaction,
    tenantId: string,
  ): Promise<RulesSnapshot> {
    const tenant = await client.tenant.findFirst({
      where: { id: tenantId, status: "active" },
      select: { createdAt: true },
    });
    if (!tenant) throw new HttpError(403, "An active tenant is required.");

    const [storedRules, factRows, latestKnowledgeRows] = await Promise.all([
      client.intentRule.findMany({
        where: { tenantId },
        orderBy: { intent: "asc" },
        select: {
          intent: true,
          label: true,
          description: true,
          mode: true,
          locked: true,
          reason: true,
          updatedAt: true,
        },
      }),
      client.$queryRaw<KnowledgeFactRow[]>`
        SELECT
          e."id"::text AS "id",
          r."title" AS "title",
          r."category"::text AS "category",
          r."content" AS "content",
          (e."approved" AND r."approvalStatus" = 'approved') AS "approved",
          r."approvalStatus"::text AS "approvalStatus",
          e."currentVersion" AS "currentVersion",
          e."updatedAt" AS "updatedAt"
        FROM "KnowledgeBaseEntry" AS e
        INNER JOIN "KnowledgeBaseRevision" AS r
          ON r."tenantId" = e."tenantId"
          AND r."entryId" = e."id"
          AND r."version" = e."currentVersion"
        WHERE e."tenantId" = ${tenantId}::uuid
          AND e."deletedAt" IS NULL
        ORDER BY e."updatedAt" DESC, e."id" ASC
      `,
      client.$queryRaw<LatestKnowledgeUpdateRow[]>`
        SELECT MAX(e."updatedAt") AS "latest"
        FROM "KnowledgeBaseEntry" AS e
        WHERE e."tenantId" = ${tenantId}::uuid
      `,
    ]);

    const facts: RulesFactSnapshot[] = factRows.map((row) => ({
      id: row.id,
      title: row.title,
      category: row.category,
      content: row.content,
      approved: row.approved,
      updatedAt: row.updatedAt.toISOString(),
      currentVersion: row.currentVersion,
      approvalStatus: row.approvalStatus,
    }));

    const storedByIntent = new Map(
      storedRules.map((rule) => [rule.intent, rule]),
    );
    const intentRules = intentValues.map((intent) => {
      const stored = storedByIntent.get(intent);
      if (!stored) {
        return enforceSafetyLocks(
          defaultIntentRules.find((rule) => rule.intent === intent)!,
        );
      }
      return enforceSafetyLocks({
        intent,
        label: stored.label,
        description: stored.description,
        mode: stored.mode,
        locked: stored.locked,
        ...(stored.reason ? { reason: stored.reason } : {}),
      });
    });

    const rules: AgentRules = {
      companyFacts: facts.map(({ id, title, category, content, approved, updatedAt }) => ({
        id,
        title,
        category,
        content,
        approved,
        updatedAt,
      })),
      intentRules,
      updatedAt: latestUpdatedAt(
        tenant.createdAt,
        facts,
        storedRules,
        latestKnowledgeRows[0]?.latest ?? null,
      ),
    };
    return { rules, facts };
  }
}
