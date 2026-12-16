import type { ExtractedTextSection } from "./knowledge-base.types.ts";

export interface TextChunk {
  content: string;
  sourceLocator: string | null;
}

export interface TextChunkingOptions {
  chunkSize?: number;
  overlap?: number;
}

export const DEFAULT_CHUNK_SIZE = 2400;
export const DEFAULT_CHUNK_OVERLAP = 240;
export const MAX_KNOWLEDGE_CHUNKS = 500;

function normalizeText(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function preferredBoundary(text: string, start: number, targetEnd: number): number {
  const floor = start + Math.floor((targetEnd - start) * 0.65);
  const boundary = Math.max(
    text.lastIndexOf("\n\n", targetEnd),
    text.lastIndexOf("\n", targetEnd),
    text.lastIndexOf(" ", targetEnd),
  );
  return boundary >= floor ? boundary : targetEnd;
}

export function chunkText(
  input: string | ExtractedTextSection[],
  options: TextChunkingOptions = {},
): TextChunk[] {
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const overlap = options.overlap ?? DEFAULT_CHUNK_OVERLAP;
  if (
    !Number.isInteger(chunkSize) ||
    !Number.isInteger(overlap) ||
    chunkSize < 100 ||
    chunkSize > 6000 ||
    overlap < 0 ||
    overlap >= chunkSize
  ) {
    throw new RangeError("Invalid text chunking options.");
  }

  const sections: ExtractedTextSection[] =
    typeof input === "string" ? [{ text: input, sourceLocator: null }] : input;
  const chunks: TextChunk[] = [];

  for (const section of sections) {
    const text = normalizeText(section.text);
    if (!text) continue;

    let start = 0;
    while (start < text.length) {
      let end = Math.min(start + chunkSize, text.length);
      if (end < text.length) end = preferredBoundary(text, start, end);
      if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1] ?? "")) end -= 1;
      const content = text.slice(start, end).trim();
      if (content) chunks.push({ content, sourceLocator: section.sourceLocator });
      if (chunks.length > MAX_KNOWLEDGE_CHUNKS) {
        throw new RangeError(`Documents are limited to ${MAX_KNOWLEDGE_CHUNKS} text chunks.`);
      }
      if (end >= text.length) break;
      const next = Math.max(start + 1, end - overlap);
      start = next;
    }
  }

  if (chunks.length === 0) throw new RangeError("Content does not contain extractable text.");
  return chunks;
}
