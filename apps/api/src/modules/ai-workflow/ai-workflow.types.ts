import type { IntelligenceActor } from "../ai-intelligence/ai-intelligence.types.ts";

export type WorkflowActor = Extract<
  IntelligenceActor,
  { actorType: "user" }
>;

export type WorkflowStage =
  | "intelligence"
  | "drafting"
  | "approval";

export interface AiWorkflowOrchestrator {
  schedule(actor: WorkflowActor, messageId: string, explicitReanalysis?: boolean): void;
  lastFailure(tenantId: string, messageId: string): Promise<{
    stage: WorkflowStage;
    safeErrorCode: string | null;
    occurredAt: Date;
  } | null>;
}

export interface WorkflowFailureRepository {
  hasWorkflowPermissions(actor: WorkflowActor): Promise<boolean>;
  lastFailure(tenantId: string, messageId: string): Promise<{
    stage: WorkflowStage;
    safeErrorCode: string | null;
    occurredAt: Date;
  } | null>;
  recordFailure(input: {
    actor: WorkflowActor;
    messageId: string;
    stage: WorkflowStage;
    safeErrorCode: string;
    now: Date;
  }): Promise<void>;
}
