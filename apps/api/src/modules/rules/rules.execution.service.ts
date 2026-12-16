import { z } from "zod";
import type {
  AutomationEvent,
  AutomationRuleRecord,
  ClaimedAutomationEvent,
  RulesExecutionRepository,
} from "./rules.execution.types.ts";
import { matchesAutomationConditions } from "./rules.execution.conditions.ts";
import {
  AutomationEventValidationError,
  parseAutomationEvent,
  parseAutomationRuleConfiguration,
} from "./rules.execution.validation.ts";

const MAX_EVENTS_PER_BATCH = 10;

export class AutomationRetryableError extends Error {
  constructor() {
    super("One or more automation rules need another execution attempt.");
    this.name = "AutomationRetryableError";
  }
}

export class RulesExecutionService {
  private readonly repository: RulesExecutionRepository;
  private readonly clock: () => Date;

  constructor(
    repository: RulesExecutionRepository,
    clock: () => Date = () => new Date(),
  ) {
    this.repository = repository;
    this.clock = clock;
  }

  async runBatch(workerId: string): Promise<void> {
    for (let count = 0; count < MAX_EVENTS_PER_BATCH; count += 1) {
      const claim = await this.repository.claimNextEvent(workerId, this.clock());
      if (!claim) return;

      try {
        await this.processClaimedEvent(claim);
      } catch (error) {
        if (error instanceof AutomationEventValidationError) {
          await this.repository.failEvent(
            claim,
            error.safeErrorCode,
            this.clock(),
          );
        } else {
          await this.repository.retryEvent(
            claim,
            error instanceof AutomationRetryableError
              ? "automation_rule_retry_pending"
              : "automation_event_processing_failed",
            this.clock(),
          );
        }
      }
    }
  }

  async processClaimedEvent(claim: ClaimedAutomationEvent): Promise<void> {
    const event = parseAutomationEvent(
      claim.triggerType,
      claim.tenantId,
      claim.sourceEventId,
      claim.payload,
    );
    const rules = await this.repository.listActiveRules(
      event.tenantId,
      event.type,
    );
    let retryRequired = false;

    for (const rule of rules) {
      if (!this.isInScope(rule, event)) {
        await this.repository.recordRuleDecision({
          claim,
          event,
          rule,
          decision: {
            status: "blocked",
            safeErrorCode: "automation_rule_scope_mismatch",
          },
          now: this.clock(),
        });
        continue;
      }

      let configuration: ReturnType<typeof parseAutomationRuleConfiguration>;
      try {
        configuration = parseAutomationRuleConfiguration(
          rule.triggerType,
          rule.conditions,
          rule.actions,
        );
      } catch (error) {
        if (!(error instanceof z.ZodError)) throw error;
        await this.repository.recordRuleDecision({
          claim,
          event,
          rule,
          decision: {
            status: "blocked",
            safeErrorCode: "automation_rule_configuration_invalid",
          },
          now: this.clock(),
        });
        continue;
      }

      if (!matchesAutomationConditions(event, configuration.conditions)) {
        await this.repository.recordRuleDecision({
          claim,
          event,
          rule,
          decision: { status: "skipped", safeErrorCode: null },
          now: this.clock(),
        });
        continue;
      }

      try {
        await this.repository.executeRule({
          claim,
          event,
          rule,
          action: configuration.actions.actions[0]!,
          now: this.clock(),
        });
      } catch {
        const retryable = await this.repository.recordRuleFailure({
          claim,
          event,
          rule,
          safeErrorCode: "automation_action_execution_failed",
          now: this.clock(),
        });
        retryRequired ||= retryable;
      }
    }

    if (retryRequired) throw new AutomationRetryableError();
    await this.repository.completeEvent(claim, this.clock());
  }

  private isInScope(
    rule: AutomationRuleRecord,
    event: AutomationEvent,
  ): boolean {
    return rule.tenantId === event.tenantId &&
      rule.triggerType === event.type &&
      rule.status === "active" &&
      Number.isInteger(rule.version) &&
      rule.version > 0;
  }
}
