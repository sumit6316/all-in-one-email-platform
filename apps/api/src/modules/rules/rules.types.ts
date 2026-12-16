import type { KnowledgeApprovalService } from "../knowledge-base/approval-workflow.service.ts";
import type { KnowledgeBaseService } from "../knowledge-base/knowledge-base.service.ts";
import type {
  KnowledgeBaseTransaction,
  PreparedKnowledgeRevision,
  PreparedKnowledgeWrite,
} from "../knowledge-base/knowledge-base.types.ts";
import type { KnowledgeBaseCategory } from "../../generated/prisma/client.ts";

export type IntentRuleMode =
  | "human_approval"
  | "autopilot"
  | "human_escalation_required";

export type IntentRuleIntent =
  | "interested"
  | "meeting_request"
  | "pricing_question"
  | "faq"
  | "objection"
  | "not_now"
  | "unsubscribe"
  | "bounce"
  | "wrong_person"
  | "neutral"
  | "angry_legal"
  | "unknown";

export interface CompanyFact {
  id: string;
  title: string;
  category: KnowledgeBaseCategory;
  content: string;
  approved: boolean;
  updatedAt: string;
}

export interface IntentRule {
  intent: IntentRuleIntent;
  label: string;
  description: string;
  mode: IntentRuleMode;
  locked: boolean;
  reason?: string;
}

export interface AgentRules {
  companyFacts: CompanyFact[];
  intentRules: IntentRule[];
  updatedAt: string;
}

export interface RulesActor {
  tenantId: string;
  membershipId: string;
  userId: string;
  permissions: string[];
}

export interface RulesFactSnapshot extends CompanyFact {
  currentVersion: number;
  approvalStatus: "draft" | "pending" | "approved" | "rejected";
}

export interface RulesSnapshot {
  rules: AgentRules;
  facts: RulesFactSnapshot[];
}

export interface RulesRepository {
  getSnapshot(tenantId: string): Promise<RulesSnapshot>;
  updateConfiguration(
    actor: RulesActor,
    intentRules: IntentRule[],
    expectedUpdatedAt: string,
    now: Date,
    applyKnowledge: (
      transaction: KnowledgeBaseTransaction | undefined,
      snapshot: RulesSnapshot,
      now: Date,
    ) => Promise<void>,
  ): Promise<AgentRules>;
}

export interface RulesKnowledgeService {
  getById(
    tenantId: string,
    entryId: string,
    transaction?: KnowledgeBaseTransaction,
  ): ReturnType<KnowledgeBaseService["getById"]>;
  prepareManualSource(
    input: { title: string; category: KnowledgeBaseCategory; content: string },
  ): ReturnType<KnowledgeBaseService["prepareManualSource"]>;
  createPrepared(
    context: { tenantId: string; membershipId: string; userId: string },
    prepared: PreparedKnowledgeWrite,
    transaction?: KnowledgeBaseTransaction,
  ): ReturnType<KnowledgeBaseService["createPrepared"]>;
  prepareRevision(
    context: { tenantId: string; membershipId: string; userId: string },
    entryId: string,
    input: { title: string; category: KnowledgeBaseCategory; content: string },
    expectedVersion: number,
  ): ReturnType<KnowledgeBaseService["prepareRevision"]>;
  revisePrepared(
    context: { tenantId: string; membershipId: string; userId: string },
    prepared: PreparedKnowledgeRevision,
    transaction?: KnowledgeBaseTransaction,
  ): ReturnType<KnowledgeBaseService["revisePrepared"]>;
  archive(
    context: { tenantId: string; membershipId: string; userId: string },
    entryId: string,
    expectedVersion?: number,
    transaction?: KnowledgeBaseTransaction,
  ): ReturnType<KnowledgeBaseService["archive"]>;
}

export interface RulesApprovalService {
  submit(
    context: { tenantId: string; membershipId: string; userId: string },
    entryId: string,
    expectedVersion?: number,
    transaction?: KnowledgeBaseTransaction,
  ): ReturnType<KnowledgeApprovalService["submit"]>;
  approve(
    context: { tenantId: string; membershipId: string; userId: string },
    entryId: string,
    expectedVersion?: number,
    transaction?: KnowledgeBaseTransaction,
  ): ReturnType<KnowledgeApprovalService["approve"]>;
}
