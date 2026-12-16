import { HttpError } from "../../errors/http-error.ts";
import type {
  KnowledgeBaseContext,
  KnowledgeBaseRepository,
  KnowledgeBaseTransaction,
  KnowledgeSourceDetails,
  KnowledgeWriteResult,
} from "./knowledge-base.types.ts";
import { KnowledgeBaseService } from "./knowledge-base.service.ts";

function assertTransition(result: KnowledgeWriteResult): void {
  if (result.kind === "notFound") throw new HttpError(404, "Knowledge source not found.");
  if (result.kind === "invalidActor") {
    throw new HttpError(403, "An active tenant membership is required.");
  }
  if (result.kind === "conflict") {
    throw new HttpError(409, "Knowledge source changed during this update.");
  }
  if (result.kind === "invalidTransition") {
    throw new HttpError(409, `Knowledge approval state is ${result.status}.`);
  }
}

export class KnowledgeApprovalService {
  private readonly repository: KnowledgeBaseRepository;
  private readonly knowledgeBaseService: KnowledgeBaseService;

  constructor(
    repository: KnowledgeBaseRepository,
    knowledgeBaseService: KnowledgeBaseService,
  ) {
    this.repository = repository;
    this.knowledgeBaseService = knowledgeBaseService;
  }

  submit(
    context: KnowledgeBaseContext,
    entryId: string,
    expectedVersion?: number,
    transaction?: KnowledgeBaseTransaction,
  ): Promise<KnowledgeSourceDetails> {
    return this.transition(context, entryId, "submit", expectedVersion, transaction);
  }

  approve(
    context: KnowledgeBaseContext,
    entryId: string,
    expectedVersion?: number,
    transaction?: KnowledgeBaseTransaction,
  ): Promise<KnowledgeSourceDetails> {
    return this.transition(context, entryId, "approve", expectedVersion, transaction);
  }

  reject(
    context: KnowledgeBaseContext,
    entryId: string,
    expectedVersion?: number,
    transaction?: KnowledgeBaseTransaction,
  ): Promise<KnowledgeSourceDetails> {
    return this.transition(context, entryId, "reject", expectedVersion, transaction);
  }

  private async transition(
    context: KnowledgeBaseContext,
    entryId: string,
    action: "submit" | "approve" | "reject",
    expectedVersion?: number,
    transaction?: KnowledgeBaseTransaction,
  ): Promise<KnowledgeSourceDetails> {
    const result = await this.repository.transitionApproval(
      context,
      entryId,
      action,
      new Date(),
      expectedVersion,
      transaction,
    );
    assertTransition(result);
    return this.knowledgeBaseService.getById(context.tenantId, entryId, transaction);
  }
}
