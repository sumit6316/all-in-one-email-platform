import { HttpError } from "../../errors/http-error.ts";
import type {
  AgentRules,
  CompanyFact,
  IntentRule,
  RulesActor,
  RulesKnowledgeService,
  RulesApprovalService,
  RulesRepository,
  RulesSnapshot,
} from "./rules.types.ts";
import type { AgentRulesInput } from "./rules.validation.ts";
import type { KnowledgeBaseTransaction } from "../knowledge-base/knowledge-base.types.ts";

interface FactChange {
  fact: CompanyFact;
  current?: RulesSnapshot["facts"][number];
}

function context(actor: RulesActor) {
  return {
    tenantId: actor.tenantId,
    membershipId: actor.membershipId,
    userId: actor.userId,
  };
}

function requirePermission(actor: RulesActor, permission: string): void {
  if (!actor.permissions.includes(permission)) {
    throw new HttpError(403, "Permission denied.");
  }
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function sameFactContent(
  current: RulesSnapshot["facts"][number],
  requested: CompanyFact,
): boolean {
  return current.title === requested.title &&
    current.category === requested.category &&
    current.content === requested.content;
}

function enforceLockedRules(rules: IntentRule[]): IntentRule[] {
  return rules.map((rule) => {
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
  });
}

export class RulesService {
  private readonly repository: RulesRepository;
  private readonly knowledge: RulesKnowledgeService;
  private readonly approvals: RulesApprovalService;
  private readonly clock: () => Date;

  constructor(
    repository: RulesRepository,
    knowledge: RulesKnowledgeService,
    approvals: RulesApprovalService,
    clock: () => Date = () => new Date(),
  ) {
    this.repository = repository;
    this.knowledge = knowledge;
    this.approvals = approvals;
    this.clock = clock;
  }

  async get(tenantId: string): Promise<AgentRules> {
    return (await this.repository.getSnapshot(tenantId)).rules;
  }

  async update(actor: RulesActor, input: AgentRulesInput): Promise<AgentRules> {
    const snapshot = await this.repository.getSnapshot(actor.tenantId);
    if (snapshot.rules.updatedAt !== input.updatedAt) {
      throw new HttpError(409, "Agent rules changed; reload them before updating.");
    }

    const initialChanges = this.resolveFactChanges(actor, input, snapshot);
    const preparedCreates = new Map<string, Awaited<
      ReturnType<RulesKnowledgeService["prepareManualSource"]>
    >>();
    const preparedRevisions = new Map<string, Awaited<
      ReturnType<RulesKnowledgeService["prepareRevision"]>
    >>();
    for (const { fact, current } of initialChanges.changes) {
      if (!current) {
        preparedCreates.set(fact.id, await this.knowledge.prepareManualSource({
          title: fact.title,
          category: fact.category,
          content: fact.content,
        }));
      } else if (!sameFactContent(current, fact)) {
        preparedRevisions.set(fact.id, await this.knowledge.prepareRevision(
          context(actor),
          current.id,
          { title: fact.title, category: fact.category, content: fact.content },
          current.currentVersion,
        ));
      }
    }

    return this.repository.updateConfiguration(
      actor,
      enforceLockedRules(input.intentRules),
      input.updatedAt,
      this.clock(),
      async (transaction, currentSnapshot) => {
        const { changes, archived } = this.resolveFactChanges(actor, input, currentSnapshot);
        for (const { fact, current } of changes) {
          if (!current) {
            const prepared = preparedCreates.get(fact.id);
            if (!prepared) throw new HttpError(409, "Company facts changed; reload them before updating.");
            const created = await this.knowledge.createPrepared(
              context(actor),
              prepared,
              transaction,
            );
            if (fact.approved) {
              await this.approveFact(
                actor,
                created.source.id,
                created.source.currentVersion,
                transaction,
              );
            }
            continue;
          }

          const contentChanged = !sameFactContent(current, fact);
          let updated = contentChanged
            ? await this.knowledge.revisePrepared(
                context(actor),
                this.requirePreparedRevision(preparedRevisions.get(fact.id)),
                transaction,
              )
            : await this.knowledge.getById(actor.tenantId, current.id, transaction);

          if (fact.approved && !updated.approved) {
            await this.approveFact(actor, current.id, updated.currentVersion, transaction);
          } else if (!fact.approved && updated.approved) {
            throw new HttpError(
              409,
              "An approved fact must be revised before it can become unapproved.",
            );
          }
        }

        for (const fact of archived) {
          await this.knowledge.archive(
            context(actor),
            fact.id,
            fact.currentVersion,
            transaction,
          );
        }
      },
    );
  }

  private resolveFactChanges(
    actor: RulesActor,
    input: AgentRulesInput,
    snapshot: RulesSnapshot,
  ): { changes: FactChange[]; archived: RulesSnapshot["facts"] } {
    if (snapshot.rules.updatedAt !== input.updatedAt) {
      throw new HttpError(409, "Agent rules changed; reload them before updating.");
    }
    const factsById = new Map(snapshot.facts.map((fact) => [fact.id, fact]));
    const changes: FactChange[] = input.companyFacts.map((fact) => {
      const current = isUuid(fact.id) ? factsById.get(fact.id) : undefined;
      if (current && current.updatedAt !== fact.updatedAt) {
        throw new HttpError(409, "Company facts changed; reload them before updating.");
      }
      return { fact, ...(current ? { current } : {}) };
    });
    const retainedIds = new Set(changes.flatMap(({ current }) => current ? [current.id] : []));
    const archived = snapshot.facts.filter((fact) => !retainedIds.has(fact.id));
    this.authorizeFactChanges(actor, changes, archived);
    return { changes, archived };
  }

  private requirePreparedRevision(
    prepared: Awaited<ReturnType<RulesKnowledgeService["prepareRevision"]>> | undefined,
  ): Awaited<ReturnType<RulesKnowledgeService["prepareRevision"]>> {
    if (!prepared) throw new HttpError(409, "Company facts changed; reload them before updating.");
    return prepared;
  }

  private authorizeFactChanges(
    actor: RulesActor,
    changes: FactChange[],
    archived: RulesSnapshot["facts"],
  ): void {
    for (const { fact, current } of changes) {
      const contentChanged = !current || !sameFactContent(current, fact);
      if (!current) requirePermission(actor, "knowledge:create");
      else if (contentChanged) requirePermission(actor, "knowledge:update");

      if (fact.approved && (!current?.approved || contentChanged)) {
        requirePermission(actor, "knowledge:submit");
        requirePermission(actor, "knowledge:approve");
      }
      if (current?.approved && !fact.approved && !contentChanged) {
        throw new HttpError(
          409,
          "An approved fact must be revised before it can become unapproved.",
        );
      }
    }
    if (archived.length > 0) requirePermission(actor, "knowledge:delete");
  }

  private async approveFact(
    actor: RulesActor,
    entryId: string,
    expectedVersion: number,
    transaction: KnowledgeBaseTransaction | undefined,
  ): Promise<void> {
    await this.approvals.submit(context(actor), entryId, expectedVersion, transaction);
    await this.approvals.approve(context(actor), entryId, expectedVersion, transaction);
  }
}
