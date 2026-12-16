import { z } from "zod";
import { HttpError } from "../../errors/http-error.ts";
import type { KnowledgeEmbeddingProvider } from "./knowledge-base.types.ts";

export const EMBEDDING_DIMENSIONS = 1536;
const MAX_EMBEDDING_BATCH_SIZE = 64;

const embeddingResponseSchema = z.object({
  data: z.array(
    z.object({
      index: z.number().int().nonnegative(),
      embedding: z.array(z.number().finite()).length(EMBEDDING_DIMENSIONS),
    }),
  ),
});

export interface OpenAIEmbeddingOptions {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  fetchImplementation?: typeof fetch;
}

export class OpenAIEmbeddingProvider implements KnowledgeEmbeddingProvider {
  readonly model: string;
  readonly dimensions = EMBEDDING_DIMENSIONS;
  private readonly apiKey?: string;
  private readonly endpoint: URL;
  private readonly fetchImplementation: typeof fetch;

  constructor(options: OpenAIEmbeddingOptions) {
    this.apiKey = options.apiKey;
    this.model = options.model ?? "text-embedding-3-small";
    this.endpoint = new URL("embeddings", options.baseUrl ?? "https://api.openai.com/v1/");
    this.fetchImplementation = options.fetchImplementation ?? fetch;
  }

  async embed(inputs: string[]): Promise<number[][]> {
    if (!this.apiKey) throw new HttpError(503, "Embedding provider is not configured.");
    if (inputs.length === 0 || inputs.length > MAX_EMBEDDING_BATCH_SIZE) {
      throw new HttpError(400, `Embedding requests must contain 1-${MAX_EMBEDDING_BATCH_SIZE} texts.`);
    }

    let response: Response;
    try {
      response = await this.fetchImplementation(this.endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ model: this.model, input: inputs }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new HttpError(503, "Embedding provider is temporarily unavailable.");
    }

    if (!response.ok) {
      throw new HttpError(503, "Embedding provider is temporarily unavailable.");
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new HttpError(503, "Embedding provider returned an invalid response.");
    }
    const parsed = embeddingResponseSchema.safeParse(payload);
    if (!parsed.success || parsed.data.data.length !== inputs.length) {
      throw new HttpError(503, "Embedding provider returned an invalid response.");
    }

    const vectors = new Array<number[] | undefined>(inputs.length);
    for (const item of parsed.data.data) {
      if (item.index >= inputs.length || vectors[item.index] !== undefined) {
        throw new HttpError(503, "Embedding provider returned an invalid response.");
      }
      vectors[item.index] = item.embedding;
    }
    if (vectors.some((vector) => vector === undefined)) {
      throw new HttpError(503, "Embedding provider returned an invalid response.");
    }
    return vectors.map((vector) => {
      if (!vector) throw new HttpError(503, "Embedding provider returned an invalid response.");
      return vector;
    });
  }
}

export async function embedInBatches(
  provider: KnowledgeEmbeddingProvider,
  texts: string[],
): Promise<number[][]> {
  const vectors: number[][] = [];
  for (let index = 0; index < texts.length; index += MAX_EMBEDDING_BATCH_SIZE) {
    const batch = texts.slice(index, index + MAX_EMBEDDING_BATCH_SIZE);
    const batchVectors = await provider.embed(batch);
    if (
      batchVectors.length !== batch.length ||
      batchVectors.some(
        (vector) =>
          vector.length !== provider.dimensions ||
          vector.some((value) => !Number.isFinite(value)),
      )
    ) {
      throw new HttpError(503, "Embedding provider returned an invalid response.");
    }
    vectors.push(...batchVectors);
  }
  return vectors;
}
