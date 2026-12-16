import { createHash } from "node:crypto";
import type { KnowledgeSourceType } from "../../generated/prisma/client.ts";
import { HttpError } from "../../errors/http-error.ts";
import type {
  KnowledgeBaseContext,
  KnowledgeBaseRepository,
  KnowledgeBaseTransaction,
  KnowledgeChunkInput,
  KnowledgeEmbeddingProvider,
  KnowledgeEntryRecord,
  KnowledgeListQuery,
  KnowledgePage,
  KnowledgeSourceDetails,
  KnowledgeSourceInput,
  KnowledgeSourceSummary,
  PreparedKnowledgeRevision,
  PreparedKnowledgeWrite,
  KnowledgeWriteResult,
} from "./knowledge-base.types.ts";
import type {
  CreateFaqInput,
  CreateKnowledgeInput,
  CreateWebsiteInput,
  UpdateKnowledgeInput,
  WebsiteIngestionInput,
} from "./knowledge-base.validation.ts";
import {
  DocumentExtractionService,
  DOCUMENT_MIME_TYPES,
} from "./document-extraction.service.ts";
import { embedInBatches } from "./embedding-provider.service.ts";
import { chunkText, type TextChunkingOptions } from "./text-chunking.service.ts";

function currentRevision(entry: KnowledgeEntryRecord) {
  const revision = entry.revisions.find((item) => item.version === entry.currentVersion);
  if (!revision) throw new Error("Knowledge source has no matching current revision.");
  return revision;
}

function currentContent(entry: KnowledgeEntryRecord): string {
  if (typeof entry.content !== "string") {
    throw new Error("Knowledge source content was not selected.");
  }
  return entry.content;
}

function toSummary(entry: KnowledgeEntryRecord): KnowledgeSourceSummary {
  const revision = currentRevision(entry);
  return {
    id: entry.id,
    title: revision.title,
    category: revision.category,
    sourceType: revision.sourceType,
    sourceUrl: revision.sourceUrl,
    currentVersion: entry.currentVersion,
    approvalStatus: revision.approvalStatus,
    approved: revision.approvalStatus === "approved" && entry.approved,
    createdAt: entry.createdAt.toISOString(),
    updatedAt: entry.updatedAt.toISOString(),
  };
}

function toDetails(entry: KnowledgeEntryRecord): KnowledgeSourceDetails {
  const current = currentRevision(entry);
  return {
    ...toSummary(entry),
    content: currentContent(entry),
    revisions: entry.revisions.map((revision) => ({
      version: revision.version,
      title: revision.title,
      category: revision.category,
      sourceType: revision.sourceType,
      sourceUrl: revision.sourceUrl,
      approvalStatus: revision.approvalStatus,
      embeddingModel: revision.embeddingModel,
      approvedAt: revision.approvedAt?.toISOString() ?? null,
      createdAt: revision.createdAt.toISOString(),
    })),
  };
}

function sourceChecksum(
  sourceType: KnowledgeSourceType,
  sourceUrl: string | undefined,
  content: string,
): string {
  return createHash("sha256")
    .update(`${sourceType}\n${sourceUrl ?? ""}\n${content}`, "utf8")
    .digest("hex");
}

function mapWriteResult(result: KnowledgeWriteResult): {
  entry: KnowledgeEntryRecord;
  duplicate: boolean;
} {
  if (result.kind === "notFound") throw new HttpError(404, "Knowledge source not found.");
  if (result.kind === "conflict") throw new HttpError(409, "Knowledge source changed during this update.");
  if (result.kind === "invalidActor") {
    throw new HttpError(403, "An active tenant membership is required.");
  }
  if (result.kind === "invalidTransition") {
    throw new HttpError(409, `Knowledge approval state is ${result.status}.`);
  }
  return {
    entry: result.entry,
    duplicate: result.kind === "duplicate",
  };
}

export class KnowledgeBaseService {
  private readonly repository: KnowledgeBaseRepository;
  private readonly embeddingProvider: KnowledgeEmbeddingProvider;
  private readonly extraction: DocumentExtractionService;
  private readonly chunkingOptions: TextChunkingOptions;

  constructor(
    repository: KnowledgeBaseRepository,
    embeddingProvider: KnowledgeEmbeddingProvider,
    extraction = new DocumentExtractionService(),
    chunkingOptions: TextChunkingOptions = {},
  ) {
    this.repository = repository;
    this.embeddingProvider = embeddingProvider;
    this.extraction = extraction;
    this.chunkingOptions = chunkingOptions;
  }

  async list(tenantId: string, query: KnowledgeListQuery): Promise<KnowledgePage<KnowledgeSourceSummary>> {
    const result = await this.repository.list(tenantId, query);
    return {
      items: result.entries.map(toSummary),
      pagination: {
        page: query.page,
        limit: query.limit,
        total: result.total,
        totalPages: Math.ceil(result.total / query.limit),
      },
    };
  }

  async getById(
    tenantId: string,
    entryId: string,
    transaction?: KnowledgeBaseTransaction,
  ): Promise<KnowledgeSourceDetails> {
    const entry = await this.repository.getById(tenantId, entryId, transaction);
    if (!entry) throw new HttpError(404, "Knowledge source not found.");
    return toDetails(entry);
  }

  async create(
    context: KnowledgeBaseContext,
    input: CreateKnowledgeInput,
  ): Promise<{ source: KnowledgeSourceDetails; duplicate: boolean }> {
    return this.createSource(context, {
      title: input.title,
      category: input.category,
      sourceType: input.sourceType,
      content: this.extraction.normalizeContent(input.content),
    });
  }

  async createFaq(
    context: KnowledgeBaseContext,
    input: CreateFaqInput,
  ): Promise<{ source: KnowledgeSourceDetails; duplicate: boolean }> {
    const content = this.extraction.normalizeContent(
      `Question: ${input.question}\nAnswer: ${input.answer}`,
    );
    return this.createSource(context, {
      title: input.title,
      category: input.category,
      sourceType: "faq",
      content,
    });
  }

  async createWebsite(
    context: KnowledgeBaseContext,
    input: CreateWebsiteInput,
  ): Promise<{ source: KnowledgeSourceDetails; duplicate: boolean }> {
    const content = this.extraction.normalizeWebsiteContent(input.content);
    return this.createSource(context, {
      title: input.title,
      category: input.category,
      sourceType: "website",
      sourceUrl: input.sourceUrl,
      content,
    }, [{ text: content, sourceLocator: null }]);
  }

  async createDocument(
    context: KnowledgeBaseContext,
    title: string,
    category: KnowledgeSourceInput["category"],
    buffer: Buffer,
    mimeType: string,
  ): Promise<{ source: KnowledgeSourceDetails; duplicate: boolean }> {
    const extracted = await this.extraction.extract(buffer, mimeType);
    const sourceType = this.sourceTypeForMime(mimeType);
    return this.createSource(
      context,
      {
        title,
        category,
        sourceType,
        content: extracted.content,
      },
      extracted.sections,
    );
  }

  async reviseDocument(
    context: KnowledgeBaseContext,
    entryId: string,
    buffer: Buffer,
    mimeType: string,
  ): Promise<KnowledgeSourceDetails> {
    const entry = await this.repository.getById(context.tenantId, entryId);
    if (!entry) throw new HttpError(404, "Knowledge source not found.");
    const current = currentRevision(entry);
    const extracted = await this.extraction.extract(buffer, mimeType);
    const source: KnowledgeSourceInput = {
      title: current.title,
      category: current.category,
      sourceType: this.sourceTypeForMime(mimeType),
      content: extracted.content,
      sourceChecksum: sourceChecksum(
        this.sourceTypeForMime(mimeType),
        undefined,
        extracted.content,
      ),
    };
    const chunks = await this.buildChunks(extracted.sections);
    const result = mapWriteResult(
      await this.repository.createRevision(
        context,
        entryId,
        source,
        chunks,
        this.embeddingProvider.model,
        new Date(),
      ),
    );
    return toDetails(result.entry);
  }

  async ingestWebsite(
    context: KnowledgeBaseContext,
    entryId: string,
    input: WebsiteIngestionInput,
  ): Promise<KnowledgeSourceDetails> {
    const entry = await this.repository.getById(context.tenantId, entryId);
    if (!entry) throw new HttpError(404, "Knowledge source not found.");
    const current = currentRevision(entry);
    const content = this.extraction.normalizeWebsiteContent(input.content);
    const title = input.title ?? current.title;
    const category = input.category ?? current.category;
    return this.createNextRevision(context, entryId, {
      title,
      category,
      sourceType: "website",
      sourceUrl: input.sourceUrl,
      content,
    }, [{ text: content, sourceLocator: null }]);
  }

  async update(
    context: KnowledgeBaseContext,
    entryId: string,
    input: UpdateKnowledgeInput,
    expectedVersion?: number,
  ): Promise<KnowledgeSourceDetails> {
    const entry = await this.repository.getById(context.tenantId, entryId);
    if (!entry) throw new HttpError(404, "Knowledge source not found.");
    if (expectedVersion !== undefined && entry.currentVersion !== expectedVersion) {
      throw new HttpError(409, "Knowledge source changed during this update.");
    }
    const current = currentRevision(entry);
    const content = this.extraction.normalizeContent(input.content ?? currentContent(entry));
    const source: Omit<KnowledgeSourceInput, "sourceChecksum"> = {
      title: input.title ?? current.title,
      category: input.category ?? current.category,
      sourceType: current.sourceType,
      ...(current.sourceUrl ? { sourceUrl: current.sourceUrl } : {}),
      content,
    };
    if (
      source.title === current.title &&
      source.category === current.category &&
      source.content === currentContent(entry)
    ) {
      return toDetails(entry);
    }
    return this.createNextRevision(
      context,
      entryId,
      source,
      [{ text: content, sourceLocator: current.sourceUrl }],
      expectedVersion,
    );
  }

  async reindex(context: KnowledgeBaseContext, entryId: string): Promise<KnowledgeSourceDetails> {
    const current = await this.repository.getCurrentRevision(context.tenantId, entryId);
    if (!current) throw new HttpError(404, "Knowledge source not found.");
    const chunks: KnowledgeChunkInput[] = current.chunks.length > 0
      ? await this.embedExistingChunks(current.chunks)
      : await this.buildChunks([{
          text: current.revision.content,
          sourceLocator: current.revision.sourceUrl,
        }]);
    const result = mapWriteResult(
      await this.repository.reindex(
        context,
        entryId,
        current.revision.version,
        chunks,
        this.embeddingProvider.model,
        new Date(),
      ),
    );
    return toDetails(result.entry);
  }

  async archive(
    context: KnowledgeBaseContext,
    entryId: string,
    expectedVersion?: number,
    transaction?: KnowledgeBaseTransaction,
  ): Promise<void> {
    mapWriteResult(
      await this.repository.archive(context, entryId, new Date(), expectedVersion, transaction),
    );
  }

  async prepareManualSource(input: {
    title: string;
    category: KnowledgeSourceInput["category"];
    content: string;
  }): Promise<PreparedKnowledgeWrite> {
    const content = this.extraction.normalizeContent(input.content);
    const source: KnowledgeSourceInput = {
      title: input.title,
      category: input.category,
      sourceType: "manual",
      content,
      sourceChecksum: sourceChecksum("manual", undefined, content),
    };
    const chunks = await this.buildChunks([{ text: content, sourceLocator: null }]);
    return {
      source,
      chunks,
      embeddingModel: this.embeddingProvider.model,
    };
  }

  async createPrepared(
    context: KnowledgeBaseContext,
    prepared: PreparedKnowledgeWrite,
    transaction?: KnowledgeBaseTransaction,
  ): Promise<{ source: KnowledgeSourceDetails; duplicate: boolean }> {
    const result = mapWriteResult(
      await this.repository.create(
        context,
        prepared.source,
        prepared.chunks,
        prepared.embeddingModel,
        new Date(),
        transaction,
      ),
    );
    return {
      source: toDetails(result.entry),
      duplicate: result.duplicate,
    };
  }

  async prepareRevision(
    context: KnowledgeBaseContext,
    entryId: string,
    input: { title: string; category: KnowledgeSourceInput["category"]; content: string },
    expectedVersion: number,
  ): Promise<PreparedKnowledgeRevision> {
    const entry = await this.repository.getById(context.tenantId, entryId);
    if (!entry) throw new HttpError(404, "Knowledge source not found.");
    if (entry.currentVersion !== expectedVersion) {
      throw new HttpError(409, "Knowledge source changed during this update.");
    }

    const current = currentRevision(entry);
    const content = this.extraction.normalizeContent(input.content);
    const source: KnowledgeSourceInput = {
      title: input.title,
      category: input.category,
      sourceType: current.sourceType,
      ...(current.sourceUrl ? { sourceUrl: current.sourceUrl } : {}),
      content,
      sourceChecksum: sourceChecksum(current.sourceType, current.sourceUrl ?? undefined, content),
    };
    const chunks = await this.buildChunks([{
      text: content,
      sourceLocator: current.sourceUrl,
    }]);
    return {
      entryId,
      expectedVersion,
      source,
      chunks,
      embeddingModel: this.embeddingProvider.model,
    };
  }

  async revisePrepared(
    context: KnowledgeBaseContext,
    prepared: PreparedKnowledgeRevision,
    transaction?: KnowledgeBaseTransaction,
  ): Promise<KnowledgeSourceDetails> {
    const result = mapWriteResult(
      await this.repository.createRevision(
        context,
        prepared.entryId,
        prepared.source,
        prepared.chunks,
        prepared.embeddingModel,
        new Date(),
        prepared.expectedVersion,
        transaction,
      ),
    );
    return toDetails(result.entry);
  }

  async createSource(
    context: KnowledgeBaseContext,
    input: Omit<KnowledgeSourceInput, "sourceChecksum">,
    sections: Array<{ text: string; sourceLocator: string | null }> = [
      { text: input.content, sourceLocator: input.sourceUrl ?? null },
    ],
  ): Promise<{ source: KnowledgeSourceDetails; duplicate: boolean }> {
    const source: KnowledgeSourceInput = {
      ...input,
      sourceChecksum: sourceChecksum(input.sourceType, input.sourceUrl, input.content),
    };
    const existing = await this.repository.findDuplicate(
      context.tenantId,
      source.sourceType,
      source.sourceChecksum,
    );
    if (existing) {
      if (existing.deletedAt) throw new HttpError(409, "This source is already archived.");
      return { source: toDetails(existing), duplicate: true };
    }
    const chunks = await this.buildChunks(sections);
    const result = mapWriteResult(
      await this.repository.create(
        context,
        source,
        chunks,
        this.embeddingProvider.model,
        new Date(),
      ),
    );
    return { source: toDetails(result.entry), duplicate: result.duplicate };
  }

  private async createNextRevision(
    context: KnowledgeBaseContext,
    entryId: string,
    input: Omit<KnowledgeSourceInput, "sourceChecksum">,
    sections: Array<{ text: string; sourceLocator: string | null }>,
    expectedVersion?: number,
  ): Promise<KnowledgeSourceDetails> {
    const source: KnowledgeSourceInput = {
      ...input,
      sourceChecksum: sourceChecksum(input.sourceType, input.sourceUrl, input.content),
    };
    const chunks = await this.buildChunks(sections);
    const result = mapWriteResult(
      await this.repository.createRevision(
        context,
        entryId,
        source,
        chunks,
        this.embeddingProvider.model,
        new Date(),
        expectedVersion,
      ),
    );
    return toDetails(result.entry);
  }

  private async buildChunks(
    sections: Array<{ text: string; sourceLocator: string | null }>,
  ): Promise<KnowledgeChunkInput[]> {
    let textChunks;
    try {
      textChunks = chunkText(sections, this.chunkingOptions);
    } catch (error) {
      if (error instanceof RangeError) {
        throw new HttpError(413, "Knowledge source exceeds the chunking limits.");
      }
      throw error;
    }
    const vectors = await embedInBatches(
      this.embeddingProvider,
      textChunks.map((chunk) => chunk.content),
    );
    return textChunks.map((chunk, index) => {
      const embedding = vectors[index];
      if (!embedding) throw new Error("Embedding provider returned an incomplete result.");
      return { ...chunk, embedding };
    });
  }

  private async embedExistingChunks(
    chunks: Array<{ content: string; sourceLocator: string | null }>,
  ): Promise<KnowledgeChunkInput[]> {
    const vectors = await embedInBatches(
      this.embeddingProvider,
      chunks.map((chunk) => chunk.content),
    );
    return chunks.map((chunk, index) => {
      const embedding = vectors[index];
      if (!embedding) throw new Error("Embedding provider returned an incomplete result.");
      return { ...chunk, embedding };
    });
  }

  private sourceTypeForMime(mimeType: string): KnowledgeSourceType {
    if (mimeType === DOCUMENT_MIME_TYPES.pdf) return "pdf";
    if (mimeType === DOCUMENT_MIME_TYPES.docx) return "docx";
    if (mimeType === DOCUMENT_MIME_TYPES.txt) return "txt";
    throw new HttpError(415, "Only PDF, DOCX, and plain-text documents are supported.");
  }
}
