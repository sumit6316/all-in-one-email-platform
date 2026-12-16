import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../../generated/prisma/client.ts";
import { env } from "../../config/env.ts";
import { logger } from "../../logger.ts";
import { AuthService } from "../../auth/auth.service.ts";
import { PrismaAuthRepository } from "../../auth/prisma-auth.repository.ts";
import type { OutboundEmailService } from "../outbound-emails/outbound-email.service.ts";
import { createPrismaOutboundEmailService } from "../outbound-emails/outbound-email.routes.ts";
import { PrismaApprovalRepository } from "../ai-approvals/ai-approvals.repository.ts";
import { AiApprovalService } from "../ai-approvals/ai-approvals.service.ts";
import { PrismaReplyDraftRepository } from "../ai-reply-drafting/ai-reply-drafting.repository.ts";
import { AiReplyDraftingService } from "../ai-reply-drafting/ai-reply-drafting.service.ts";
import { GeminiReplyDraftProvider } from "../ai-reply-drafting/gemini-reply-draft.provider.ts";
import { PrismaKnowledgeBaseRepository } from "../knowledge-base/knowledge-base.repository.ts";
import { OpenAIEmbeddingProvider } from "../knowledge-base/embedding-provider.service.ts";
import { KnowledgeRetrievalService } from "../knowledge-base/retrieval.service.ts";
import type { ReplyDraftActor } from "../ai-reply-drafting/ai-reply-drafting.types.ts";
import type { ApprovalActor } from "../ai-approvals/ai-approvals.types.ts";
import type { FollowUpActor } from "./follow-up.types.ts";
import {
  PrismaFollowUpWorkerRepository,
  type FollowUpExecutionJob,
  type FollowUpSendJob,
} from "./follow-up-worker.repository.ts";

const WORKER_INTERVAL_MS = 5_000;
const MAX_JOBS_PER_TICK = 10;
const FOLLOW_UP_APPROVAL_TTL_MS = 7 * 24 * 60 * 60_000;

interface FollowUpWorkerRepository {
  sweepInvalidPending(now: Date, limit?: number): Promise<number>;
  syncApprovals(now: Date, limit?: number): Promise<number>;
  claimDraftJob(now: Date): Promise<FollowUpExecutionJob | null>;
  attachGeneratedDraft(job: FollowUpExecutionJob, draftVersionId: string, now: Date): Promise<string | null>;
  awaitApproval(job: FollowUpExecutionJob, draftVersionId: string, now: Date): Promise<boolean>;
  failDraft(job: FollowUpExecutionJob, code: string, now: Date): Promise<void>;
  claimSendJob(now: Date): Promise<FollowUpSendJob | null>;
  completeSend(job: FollowUpSendJob, now: Date): Promise<void>;
  recordSendFailure(job: FollowUpSendJob, errorCode: string, now: Date): Promise<void>;
}

interface ReplyDraftGenerator {
  createFollowUpDraft(
    actor: ReplyDraftActor,
    conversationId: string,
    followUp: {
      step: number;
      previousOutboundSubject: string;
      previousOutboundBody: string;
      previousOutboundAt: string;
    },
  ): Promise<{ status: "drafted" | "processing" | "no_relevant_context"; draft: { id: string } | null }>;
}

interface ApprovalSubmitter {
  submit(actor: ApprovalActor, draftVersionId: string, expiresAt?: Date): Promise<unknown>;
}

interface OutboundSender {
  get(tenantId: string, messageId: string): Promise<{ status: string }>;
  send(actor: FollowUpActor, messageId: string, mode: "send" | "retry"): Promise<{
    message: { status: string };
    alreadySubmitted: boolean;
  }>;
}

function toReplyActor(actor: FollowUpActor): ReplyDraftActor {
  return { tenantId: actor.tenantId, actorType: "user", membershipId: actor.membershipId, userId: actor.userId };
}

function toApprovalActor(actor: FollowUpActor): ApprovalActor {
  return { tenantId: actor.tenantId, actorType: "user", membershipId: actor.membershipId, userId: actor.userId };
}

function safeErrorCode(error: unknown): string {
  if (error && typeof error === "object" && "statusCode" in error) {
    const status = (error as { statusCode?: unknown }).statusCode;
    if (status === 403) return "followup_actor_not_authorized";
    if (status === 409) return "followup_eligibility_changed";
    if (status === 429) return "followup_provider_rate_limited";
    if (status === 503) return "followup_provider_outcome_uncertain";
  }
  return "followup_processing_failed";
}

export class FollowUpWorker {
  private readonly repository: FollowUpWorkerRepository;
  private readonly drafting: ReplyDraftGenerator;
  private readonly approvals: ApprovalSubmitter;
  private readonly outbound: OutboundSender;
  private readonly clock: () => Date;
  private readonly workerId: string;
  private timer: NodeJS.Timeout | null = null;
  private currentRun: Promise<void> | null = null;

  constructor(
    repository: FollowUpWorkerRepository,
    drafting: ReplyDraftGenerator,
    approvals: ApprovalSubmitter,
    outbound: OutboundSender,
    clock: () => Date = () => new Date(),
    workerId = `follow-up-${randomUUID()}`,
  ) {
    this.repository = repository;
    this.drafting = drafting;
    this.approvals = approvals;
    this.outbound = outbound;
    this.clock = clock;
    this.workerId = workerId;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.runOnce();
    }, WORKER_INTERVAL_MS);
    this.timer.unref();
    void this.runOnce();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.currentRun;
  }

  async runOnce(): Promise<void> {
    if (this.currentRun) return this.currentRun;
    this.currentRun = this.processBatch().catch((error: unknown) => {
      logger.error(
        { errorType: error instanceof Error ? error.name : "unknown", workerId: this.workerId },
        "Follow-up worker batch failed",
      );
    }).finally(() => {
      this.currentRun = null;
    });
    return this.currentRun;
  }

  private async processBatch(): Promise<void> {
    const now = this.clock();
    await this.repository.sweepInvalidPending(now);
    await this.repository.syncApprovals(now);
    for (let count = 0; count < MAX_JOBS_PER_TICK; count += 1) {
      const job = await this.repository.claimDraftJob(this.clock());
      if (!job) break;
      await this.processDraft(job);
    }
    for (let count = 0; count < MAX_JOBS_PER_TICK; count += 1) {
      const job = await this.repository.claimSendJob(this.clock());
      if (!job) break;
      await this.processSend(job);
    }
  }

  private async processDraft(job: FollowUpExecutionJob): Promise<void> {
    try {
      let draftVersionId = job.draftVersionId;
      let outboundMessageId = job.outboundMessageId;
      if (!draftVersionId || !outboundMessageId) {
        const generated = await this.drafting.createFollowUpDraft(
          toReplyActor(job.actor),
          job.conversationId,
          {
            step: job.step,
            previousOutboundSubject: job.previousOutbound.subject,
            previousOutboundBody: job.previousOutbound.bodyText,
            previousOutboundAt: job.previousOutbound.submittedAt.toISOString(),
          },
        );
        if (generated.status !== "drafted" || !generated.draft) {
          await this.repository.failDraft(
            job,
            generated.status === "no_relevant_context"
              ? "approved_knowledge_not_relevant"
              : "draft_generation_in_progress",
            this.clock(),
          );
          return;
        }
        draftVersionId = generated.draft.id;
        const attachedOutboundMessageId = await this.repository.attachGeneratedDraft(
          job,
          draftVersionId,
          this.clock(),
        );
        if (!attachedOutboundMessageId) return;
        outboundMessageId = attachedOutboundMessageId;
      }

      await this.approvals.submit(
        toApprovalActor(job.actor),
        draftVersionId,
        new Date(this.clock().getTime() + FOLLOW_UP_APPROVAL_TTL_MS),
      );
      await this.repository.awaitApproval(job, draftVersionId, this.clock());
    } catch (error) {
      await this.repository.failDraft(job, safeErrorCode(error), this.clock());
    }
  }

  private async processSend(job: FollowUpSendJob): Promise<void> {
    try {
      const current = await this.outbound.get(job.tenantId, job.outboundMessageId);
      const mode = current.status === "retry_pending" ? "retry" : "send";
      const result = await this.outbound.send(job.actor, job.outboundMessageId, mode);
      if (result.alreadySubmitted || ["provider_submitted", "delivered"].includes(result.message.status)) {
        await this.repository.completeSend(job, this.clock());
        return;
      }
      await this.repository.recordSendFailure(job, "outbound_not_submitted", this.clock());
    } catch (error) {
      await this.repository.recordSendFailure(job, safeErrorCode(error), this.clock());
    }
  }
}

export function createPrismaFollowUpWorker(prisma: PrismaClient): FollowUpWorker {
  const embeddingProvider = new OpenAIEmbeddingProvider({
    apiKey: env.EMBEDDING_API_KEY,
    model: env.EMBEDDING_MODEL,
  });
  const drafting = new AiReplyDraftingService(
    new PrismaReplyDraftRepository(prisma),
    new GeminiReplyDraftProvider({
      apiKey: env.GEMINI_API_KEY,
      model: env.AI_REPLY_DRAFT_MODEL,
    }),
    new KnowledgeRetrievalService(
      new PrismaKnowledgeBaseRepository(prisma),
      embeddingProvider,
    ),
  );
  return new FollowUpWorker(
    new PrismaFollowUpWorkerRepository(prisma, `follow-up-${randomUUID()}`),
    drafting,
    new AiApprovalService(new PrismaApprovalRepository(prisma)),
    createPrismaOutboundEmailService(
      prisma,
      new AuthService(new PrismaAuthRepository(prisma)),
    ),
  );
}
