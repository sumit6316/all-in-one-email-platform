import { HttpError } from "../../errors/http-error.ts";
import type {
  KnowledgeBaseRepository,
  KnowledgeEmbeddingProvider,
  KnowledgeRetrievalResponse,
} from "./knowledge-base.types.ts";
import { embedInBatches } from "./embedding-provider.service.ts";

export class KnowledgeRetrievalService {
  private readonly repository: KnowledgeBaseRepository;
  private readonly embeddingProvider: KnowledgeEmbeddingProvider;

  constructor(
    repository: KnowledgeBaseRepository,
    embeddingProvider: KnowledgeEmbeddingProvider,
  ) {
    this.repository = repository;
    this.embeddingProvider = embeddingProvider;
  }

  async retrieve(
    tenantId: string,
    query: string,
    limit = 5,
    minimumSimilarity = 0.3,
  ): Promise<KnowledgeRetrievalResponse> {
    if (!Number.isFinite(minimumSimilarity) || minimumSimilarity < 0 || minimumSimilarity > 1) {
      throw new HttpError(400, "Invalid minimum similarity.");
    }
    const [embedding] = await embedInBatches(this.embeddingProvider, [query]);
    if (!embedding) throw new HttpError(503, "Embedding provider returned an invalid response.");
    const results = await this.repository.retrieve(
      tenantId,
      embedding,
      query,
      limit,
      minimumSimilarity,
    );
    const safeResults = results.map((result) => ({
      ...result,
      sourceTrust: "untrusted" as const,
    }));
    return {
      hasRelevantContext: safeResults.length > 0,
      noRelevantContext: safeResults.length === 0,
      results: safeResults,
    };
  }
}
