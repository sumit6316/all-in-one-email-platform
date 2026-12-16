import type {
  KnowledgeApprovalStatus,
  KnowledgeBaseCategory,
  KnowledgeSourceType,
  Prisma,
} from "../../generated/prisma/client.ts";

export type KnowledgeBaseTransaction = Prisma.TransactionClient;

export interface KnowledgeBaseContext {
  tenantId: string;
  membershipId: string;
  userId: string;
}

export interface KnowledgeListQuery {
  page: number;
  limit: number;
  search?: string;
  category?: KnowledgeBaseCategory;
  sourceType?: KnowledgeSourceType;
  approvalStatus?: KnowledgeApprovalStatus;
}

export interface KnowledgeSourceInput {
  title: string;
  category: KnowledgeBaseCategory;
  sourceType: KnowledgeSourceType;
  sourceUrl?: string;
  content: string;
  sourceChecksum: string;
}

export interface KnowledgeChunkInput {
  content: string;
  sourceLocator: string | null;
  embedding: number[];
}

export interface PreparedKnowledgeWrite {
  source: KnowledgeSourceInput;
  chunks: KnowledgeChunkInput[];
  embeddingModel: string;
}

export interface PreparedKnowledgeRevision extends PreparedKnowledgeWrite {
  entryId: string;
  expectedVersion: number;
}

export interface KnowledgeRevisionRecord {
  id: string;
  entryId: string;
  version: number;
  title: string;
  category: KnowledgeBaseCategory;
  content?: string;
  sourceType: KnowledgeSourceType;
  sourceUrl: string | null;
  sourceChecksum?: string | null;
  embeddingModel: string | null;
  approvalStatus: KnowledgeApprovalStatus;
  approvedByMembershipId: string | null;
  approvedAt: Date | null;
  createdAt: Date;
  createdByMembershipId: string | null;
}

export interface KnowledgeCurrentRevision {
  revision: KnowledgeRevisionRecord & {
    content: string;
    sourceChecksum: string | null;
  };
  chunks: Array<Pick<KnowledgeChunkInput, "content" | "sourceLocator">>;
}

export interface KnowledgeEntryRecord {
  id: string;
  tenantId: string;
  title: string;
  category: KnowledgeBaseCategory;
  content?: string;
  currentVersion: number;
  approved: boolean;
  approvedByMembershipId: string | null;
  approvedAt: Date | null;
  updatedByMembershipId: string | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  revisions: KnowledgeRevisionRecord[];
}

export interface KnowledgeSearchResult {
  chunkId: string;
  entryId: string;
  revisionId: string;
  version: number;
  title: string;
  category: KnowledgeBaseCategory;
  sourceType: KnowledgeSourceType;
  sourceUrl: string | null;
  sourceLocator: string | null;
  content: string;
  score: number;
}

export interface KnowledgePage<T> {
  items: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface KnowledgeSourceSummary {
  id: string;
  title: string;
  category: KnowledgeBaseCategory;
  sourceType: KnowledgeSourceType;
  sourceUrl: string | null;
  currentVersion: number;
  approvalStatus: KnowledgeApprovalStatus;
  approved: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeSourceDetails extends KnowledgeSourceSummary {
  content: string;
  revisions: Array<{
    version: number;
    title: string;
    category: KnowledgeBaseCategory;
    sourceType: KnowledgeSourceType;
    sourceUrl: string | null;
    approvalStatus: KnowledgeApprovalStatus;
    embeddingModel: string | null;
    approvedAt: string | null;
    createdAt: string;
  }>;
}

export interface KnowledgeRetrievalResponse {
  hasRelevantContext: boolean;
  noRelevantContext: boolean;
  results: Array<KnowledgeSearchResult & { sourceTrust: "untrusted" }>;
}

export interface KnowledgeEmbeddingProvider {
  readonly model: string;
  readonly dimensions: number;
  embed(inputs: string[]): Promise<number[][]>;
}

export type KnowledgeWriteResult =
  | { kind: "created"; entry: KnowledgeEntryRecord }
  | { kind: "duplicate"; entry: KnowledgeEntryRecord }
  | { kind: "updated"; entry: KnowledgeEntryRecord }
  | { kind: "unchanged"; entry: KnowledgeEntryRecord }
  | { kind: "notFound" }
  | { kind: "invalidActor" }
  | { kind: "conflict" }
  | { kind: "invalidTransition"; status: KnowledgeApprovalStatus };

export interface KnowledgeBaseRepository {
  list(
    tenantId: string,
    query: KnowledgeListQuery,
  ): Promise<{ entries: KnowledgeEntryRecord[]; total: number }>;
  getById(
    tenantId: string,
    entryId: string,
    transaction?: KnowledgeBaseTransaction,
  ): Promise<KnowledgeEntryRecord | null>;
  getCurrentRevision(
    tenantId: string,
    entryId: string,
  ): Promise<KnowledgeCurrentRevision | null>;
  findDuplicate(
    tenantId: string,
    sourceType: KnowledgeSourceType,
    sourceChecksum: string,
  ): Promise<KnowledgeEntryRecord | null>;
  create(
    context: KnowledgeBaseContext,
    source: KnowledgeSourceInput,
    chunks: KnowledgeChunkInput[],
    embeddingModel: string,
    now: Date,
    transaction?: KnowledgeBaseTransaction,
  ): Promise<KnowledgeWriteResult>;
  createRevision(
    context: KnowledgeBaseContext,
    entryId: string,
    source: KnowledgeSourceInput,
    chunks: KnowledgeChunkInput[],
    embeddingModel: string,
    now: Date,
    expectedVersion?: number,
    transaction?: KnowledgeBaseTransaction,
  ): Promise<KnowledgeWriteResult>;
  reindex(
    context: KnowledgeBaseContext,
    entryId: string,
    expectedVersion: number,
    chunks: KnowledgeChunkInput[],
    embeddingModel: string,
    now: Date,
    transaction?: KnowledgeBaseTransaction,
  ): Promise<KnowledgeWriteResult>;
  transitionApproval(
    context: KnowledgeBaseContext,
    entryId: string,
    action: "submit" | "approve" | "reject",
    now: Date,
    expectedVersion?: number,
    transaction?: KnowledgeBaseTransaction,
  ): Promise<KnowledgeWriteResult>;
  archive(
    context: KnowledgeBaseContext,
    entryId: string,
    now: Date,
    expectedVersion?: number,
    transaction?: KnowledgeBaseTransaction,
  ): Promise<KnowledgeWriteResult>;
  retrieve(
    tenantId: string,
    embedding: number[],
    query: string,
    limit: number,
    minimumSimilarity: number,
  ): Promise<KnowledgeSearchResult[]>;
}

export interface ExtractedTextSection {
  text: string;
  sourceLocator: string | null;
}

export interface ExtractedDocument {
  content: string;
  sections: ExtractedTextSection[];
}
