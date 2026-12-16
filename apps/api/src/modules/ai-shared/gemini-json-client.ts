import { z } from "zod";

export type GeminiProviderErrorCode =
  | "provider_not_configured"
  | "provider_timeout"
  | "provider_unavailable"
  | "invalid_provider_response";

export class GeminiProviderError extends Error {
  readonly code: GeminiProviderErrorCode;

  constructor(code: GeminiProviderErrorCode) {
    super(code);
    this.name = "GeminiProviderError";
    this.code = code;
  }
}

const responseSchema = z
  .object({
    candidates: z
      .array(
        z
          .object({
            content: z
              .object({
                parts: z.array(
                  z.object({ text: z.string().optional() }).passthrough(),
                ).optional(),
              })
              .passthrough()
              .optional(),
          })
          .passthrough(),
      )
      .optional(),
  })
  .passthrough();

export interface GeminiJsonClientOptions {
  apiKey?: string;
  model: string;
  fetchImplementation?: typeof fetch;
}

export class GeminiJsonClient {
  readonly model: string;
  private readonly apiKey?: string;
  private readonly fetchImplementation: typeof fetch;

  constructor(options: GeminiJsonClientOptions) {
    this.apiKey = options.apiKey;
    this.model = options.model;
    this.fetchImplementation = options.fetchImplementation ?? fetch;
  }

  async generateJson(
    systemInstruction: string,
    input: unknown,
    maxOutputTokens: number,
  ): Promise<unknown> {
    if (!this.apiKey) throw new GeminiProviderError("provider_not_configured");
    if (!Number.isInteger(maxOutputTokens) || maxOutputTokens < 1 || maxOutputTokens > 8192) {
      throw new RangeError("Gemini output token limit is invalid.");
    }

    const endpoint = new URL(
      `v1beta/models/${encodeURIComponent(this.model)}:generateContent`,
      "https://generativelanguage.googleapis.com/",
    );
    const requestBody = JSON.stringify({
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: [
        {
          role: "user",
          parts: [{ text: JSON.stringify(input) }],
        },
      ],
      generationConfig: {
        responseMimeType: "application/json",
        temperature: 0.1,
        maxOutputTokens,
      },
    });

    for (let attempt = 0; attempt < 2; attempt += 1) {
      let response: Response;
      try {
        response = await this.fetchImplementation(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": this.apiKey,
          },
          body: requestBody,
          signal: AbortSignal.timeout(20_000),
        });
      } catch (error) {
        if (attempt === 0 && isRetryableFetchError(error)) continue;
        throw new GeminiProviderError(
          isTimeout(error) ? "provider_timeout" : "provider_unavailable",
        );
      }

      if (!response.ok) {
        if (attempt === 0 && (response.status === 429 || response.status >= 500)) {
          continue;
        }
        throw new GeminiProviderError("provider_unavailable");
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new GeminiProviderError("invalid_provider_response");
      }
      const parsedResponse = responseSchema.safeParse(payload);
      const text = parsedResponse.success
        ? parsedResponse.data.candidates?.[0]?.content?.parts?.find(
            (part) => typeof part.text === "string",
          )?.text
        : undefined;
      if (typeof text !== "string" || !text.trim()) {
        throw new GeminiProviderError("invalid_provider_response");
      }
      try {
        return JSON.parse(text);
      } catch {
        throw new GeminiProviderError("invalid_provider_response");
      }
    }

    throw new GeminiProviderError("provider_unavailable");
  }
}

function isTimeout(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  );
}

function isRetryableFetchError(error: unknown): boolean {
  return error instanceof TypeError || isTimeout(error);
}
