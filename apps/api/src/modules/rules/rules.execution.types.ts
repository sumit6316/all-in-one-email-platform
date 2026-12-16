import type {
  AutomationRuleExecutionStatus,
  AutomationRuleStatus,
} from "../../generated/prisma/client.ts";

export type AutomationTrigger =
  | "inbound_message.received"
  | "ai_intelligence.completed";

export interface InboundMessageReceivedEvent {
  version: 1;
  type: "inbound_message.received";
  tenantId: string;
  sourceEventId: string;
  messageId: string;
  conversationId: string;
  occurredAt: string;
  message: {
    receivedAt: string;
    hasSubject: boolean;
  };
  conversation: {
    hasLead: boolean;
  };
}

export interface AiIntelligenceCompletedEvent {
  version: 1;
  type: "ai_intelligence.completed";
  tenantId: string;
  sourceEventId: string;
  analysisId: string;
  messageId: string;
  conversationId: string;
  occurredAt: string;
  messageReceivedAt: string;
  analysis: {
    intent: "meeting_request" | "faq" | "objection" | "angry_legal" | "unknown";
    urgency: "low" | "medium" | "high" | "critical";
    confidence: number;
    escalationRequired: boolean;
    fallback: boolean;
  };
}

export type AutomationEvent =
  | InboundMessageReceivedEvent
  | AiIntelligenceCompletedEvent;

export interface ClaimedAutomationEvent {
  id: string;
  tenantId: string;
  triggerType: string;
  sourceEventId: string;
  payload: unknown;
  attempts: number;
  workerId: string;
}

export interface AutomationRuleRecord {
  id: string;
  tenantId: string;
  name: string;
  status: AutomationRuleStatus;
  triggerType: string;
  conditions: unknown;
  actions: unknown;
  version: number;
  updatedAt: Date;
}

export type AutomationAction = { type: "create_review_alert" };

export interface AutomationRuleDecision {
  status: Extract<AutomationRuleExecutionStatus, "skipped" | "blocked">;
  safeErrorCode: string | null;
}

export interface RulesExecutionRepository {
  claimNextEvent(workerId: string, now: Date): Promise<ClaimedAutomationEvent | null>;
  listActiveRules(
    tenantId: string,
    triggerType: AutomationTrigger,
  ): Promise<AutomationRuleRecord[]>;
  recordRuleDecision(input: {
    claim: ClaimedAutomationEvent;
    event: AutomationEvent;
    rule: AutomationRuleRecord;
    decision: AutomationRuleDecision;
    now: Date;
  }): Promise<void>;
  executeRule(input: {
    claim: ClaimedAutomationEvent;
    event: AutomationEvent;
    rule: AutomationRuleRecord;
    action: AutomationAction;
    now: Date;
  }): Promise<void>;
  recordRuleFailure(input: {
    claim: ClaimedAutomationEvent;
    event: AutomationEvent;
    rule: AutomationRuleRecord;
    safeErrorCode: string;
    now: Date;
  }): Promise<boolean>;
  completeEvent(claim: ClaimedAutomationEvent, now: Date): Promise<void>;
  retryEvent(
    claim: ClaimedAutomationEvent,
    safeErrorCode: string,
    now: Date,
  ): Promise<void>;
  failEvent(
    claim: ClaimedAutomationEvent,
    safeErrorCode: string,
    now: Date,
  ): Promise<void>;
}
