import { logger } from "../../logger.ts";
import { HttpError } from "../../errors/http-error.ts";
import {
  GeminiProviderError,
  type GeminiProviderErrorCode,
} from "../ai-shared/gemini-json-client.ts";
import type { IntelligenceResult } from "../ai-intelligence/ai-intelligence.types.ts";
import type { CreateReplyDraftInput } from "../ai-reply-drafting/ai-reply-drafting.validation.ts";
import type { DraftDto } from "../ai-reply-drafting/ai-reply-drafting.types.ts";
import type {
  WorkflowActor,
  WorkflowFailureRepository,
  WorkflowStage,
  AiWorkflowOrchestrator as AiWorkflowPort,
} from "./ai-workflow.types.ts";

interface IntelligenceWorkflowPort {
  analyze(
    actor: WorkflowActor,
    messageId: string,
    explicitReanalysis?: boolean,
  ): Promise<{
    analysis: {
      id: string;
      conversationId: string | null;
      result: IntelligenceResult | null;
    };
    processing: boolean;
  }>;
}

interface DraftWorkflowPort {
  createDraft(
    actor: WorkflowActor,
    conversationId: string,
    input: CreateReplyDraftInput,
    regenerate?: boolean,
  ): Promise<{
    status: "drafted" | "processing" | "no_relevant_context";
    draft: DraftDto | null;
  }>;
}

interface ApprovalWorkflowPort {
  submit(
    actor: WorkflowActor,
    draftVersionId: string,
  ): Promise<unknown>;
}

const workflowPermissions = [
  "ai:intelligence:run",
  "ai:replies:create",
  "ai:replies:submit",
] as const;

class NoRelevantKnowledgeError extends Error {}

export function hasWorkflowPermissions(permissions: string[]): boolean {
  return workflowPermissions.every((permission) => permissions.includes(permission));
}

function safeErrorCode(
  error: unknown,
): GeminiProviderErrorCode | `http_${number}` | "workflow_processing_failed" | "no_relevant_context" | "embedding_provider_not_configured" {
  if (error instanceof NoRelevantKnowledgeError) return "no_relevant_context";
  if (error instanceof GeminiProviderError) return error.code;
  if (error instanceof HttpError && error.message === "Embedding provider is not configured.") {
    return "embedding_provider_not_configured";
  }
  if (error instanceof HttpError) return `http_${error.statusCode}`;
  return "workflow_processing_failed";
}

export class AiEmailWorkflowOrchestrator implements AiWorkflowPort {
  private readonly intelligence: IntelligenceWorkflowPort;
  private readonly drafting: DraftWorkflowPort;
  private readonly approvals: ApprovalWorkflowPort;
  private readonly failures: WorkflowFailureRepository;

  constructor(
    intelligence: IntelligenceWorkflowPort,
    drafting: DraftWorkflowPort,
    approvals: ApprovalWorkflowPort,
    failures: WorkflowFailureRepository,
  ) {
    this.intelligence = intelligence;
    this.drafting = drafting;
    this.approvals = approvals;
    this.failures = failures;
  }

  schedule(actor: WorkflowActor, messageId: string, explicitReanalysis = false): void {
    setImmediate(() => {
      void this.run(actor, messageId, explicitReanalysis).catch((error: unknown) => {
        logger.error(
          {
            messageId,
            safeErrorCode: safeErrorCode(error),
          },
          "AI email workflow failure could not be recorded",
        );
      });
    });
  }

  lastFailure(tenantId: string, messageId: string) {
    return this.failures.lastFailure(tenantId, messageId);
  }

  async run(
    actor: WorkflowActor,
    messageId: string,
    explicitReanalysis = false,
  ): Promise<void> {
    let stage: WorkflowStage = "intelligence";
    try {
      if (!(await this.failures.hasWorkflowPermissions(actor))) return;
      const analysis = await this.intelligence.analyze(
        actor,
        messageId,
        explicitReanalysis,
      );
      if (analysis.processing) return;
      const result = analysis.analysis.result;
      const conversationId = analysis.analysis.conversationId;
      if (
        !result ||
        !conversationId ||
        result.escalationRequired ||
        result.intent === "unknown" ||
        result.intent === "angry_legal"
      ) {
        return;
      }

      if (!(await this.failures.hasWorkflowPermissions(actor))) return;
      stage = "drafting";
      const draftResult = await this.drafting.createDraft(
        actor,
        conversationId,
        { tone: "professional" },
        explicitReanalysis,
      );
      if (draftResult.status === "no_relevant_context") {
        throw new NoRelevantKnowledgeError();
      }
      if (draftResult.status === "processing" || !draftResult.draft) {
        return;
      }

      if (!(await this.failures.hasWorkflowPermissions(actor))) return;
      stage = "approval";
      await this.approvals.submit(actor, draftResult.draft.id);
    } catch (error) {
      const code = safeErrorCode(error);
      try {
        await this.failures.recordFailure({
          actor,
          messageId,
          stage,
          safeErrorCode: code,
          now: new Date(),
        });
      } catch {
        logger.error(
          { messageId, stage, safeErrorCode: code },
          "AI workflow failure could not be persisted",
        );
      }
      logger.warn(
        { messageId, stage, safeErrorCode: code },
        "AI email workflow stopped safely",
      );
    }
  }
}
