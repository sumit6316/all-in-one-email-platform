import { TextDecoder } from "node:util";
import * as yauzl from "yauzl";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { HttpError } from "../../errors/http-error.ts";
import type { ExtractedDocument, ExtractedTextSection } from "./knowledge-base.types.ts";

export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
const MAX_EXTRACTED_CHARACTERS = 500_000;
const MAX_PDF_PAGES = 120;
const MAX_DOCX_XML_BYTES = 8 * 1024 * 1024;
const MAX_DOCX_ENTRIES = 4000;

export const DOCUMENT_MIME_TYPES = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
} as const;

function decodeXmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, entity: string) => {
    if (entity === "amp") return "&";
    if (entity === "lt") return "<";
    if (entity === "gt") return ">";
    if (entity === "quot") return '"';
    if (entity === "apos") return "'";
    const codePoint = entity.toLowerCase().startsWith("#x")
      ? Number.parseInt(entity.slice(2), 16)
      : Number.parseInt(entity.slice(1), 10);
    return Number.isInteger(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
      ? String.fromCodePoint(codePoint)
      : match;
  });
}

function normalizePlainText(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]*\n[ \t]*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function htmlToPlainText(value: string): string {
  return normalizePlainText(
    decodeXmlEntities(
      value
        .replace(/<!--[\s\S]*?-->/g, " ")
        .replace(/<(script|style|iframe|object|template|svg|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
        .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, "\n")
        .replace(/<[^>]*>/g, " "),
    )
      .replace(/&nbsp;/gi, " ")
      .replace(/&copy;/gi, "(c)")
      .replace(/&reg;/gi, "(R)"),
  );
}

async function extractPdf(buffer: Buffer): Promise<ExtractedTextSection[]> {
  if (!buffer.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
    throw new HttpError(400, "Invalid PDF document.");
  }
  const loadingTask = getDocument({
    data: new Uint8Array(buffer),
    disableFontFace: true,
    useSystemFonts: false,
    stopAtErrors: true,
    verbosity: 0,
  });
  let document: Awaited<typeof loadingTask.promise> | undefined;
  try {
    document = await loadingTask.promise;
    if (document.numPages > MAX_PDF_PAGES) {
      throw new HttpError(413, `PDF documents are limited to ${MAX_PDF_PAGES} pages.`);
    }
    const sections: ExtractedTextSection[] = [];
    let extractedCharacters = 0;
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const pageText = await page.getTextContent();
      const text = pageText.items
        .filter((item): item is typeof item & { str: string } => "str" in item)
        .map((item) => item.str)
        .join(" ");
      extractedCharacters += text.length;
      if (extractedCharacters > MAX_EXTRACTED_CHARACTERS) {
        throw new HttpError(413, "Extracted document text exceeds the size limit.");
      }
      if (text.trim()) sections.push({ text, sourceLocator: `page:${pageNumber}` });
      page.cleanup();
    }
    return sections;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "Unable to extract text from the PDF document.");
  } finally {
    await loadingTask.destroy();
  }
}

async function extractDocxXml(buffer: Buffer): Promise<string> {
  let archive: yauzl.ZipFile | undefined;
  try {
    archive = await yauzl.fromBufferPromise(buffer, {
      autoClose: false,
      decodeStrings: true,
      lazyEntries: true,
      strictFileNames: true,
      validateEntrySizes: true,
    });
    let entryCount = 0;
    let documentXml: string | undefined;
    for await (const entry of archive.eachEntry()) {
      entryCount += 1;
      if (entryCount > MAX_DOCX_ENTRIES) {
        throw new HttpError(413, "DOCX archive contains too many entries.");
      }
      if (entry.fileName !== "word/document.xml") continue;
      if (
        entry.isEncrypted() ||
        !entry.canDecodeFileData() ||
        entry.uncompressedSize > MAX_DOCX_XML_BYTES
      ) {
        throw new HttpError(400, "DOCX document uses an unsupported or unsafe archive entry.");
      }
      const stream = await archive.openReadStreamPromise(entry);
      const parts: Buffer[] = [];
      let byteCount = 0;
      for await (const part of stream) {
        const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part);
        byteCount += chunk.length;
        if (byteCount > MAX_DOCX_XML_BYTES) {
          stream.destroy();
          throw new HttpError(413, "DOCX document text exceeds the extraction limit.");
        }
        parts.push(chunk);
      }
      documentXml = Buffer.concat(parts, byteCount).toString("utf8");
      break;
    }
    if (!documentXml) throw new HttpError(400, "DOCX document is missing its main text content.");
    return documentXml;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "Unable to extract text from the DOCX document.");
  } finally {
    archive?.close();
  }
}

function extractDocxText(xml: string): string {
  const text = xml
    .replace(/<w:tab\b[^>]*\/>/g, "\t")
    .replace(/<w:br\b[^>]*\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<\/w:tr>/g, "\n")
    .replace(/<[^>]*>/g, "");
  return normalizePlainText(decodeXmlEntities(text));
}

export class DocumentExtractionService {
  normalizeContent(input: string): string {
    const content = normalizePlainText(input);
    if (!content) throw new HttpError(400, "Knowledge content must not be empty.");
    if (content.length > MAX_EXTRACTED_CHARACTERS) {
      throw new HttpError(413, "Knowledge content exceeds the size limit.");
    }
    return content;
  }

  async extract(buffer: Buffer, mimeType: string): Promise<ExtractedDocument> {
    if (buffer.length === 0 || buffer.length > MAX_DOCUMENT_BYTES) {
      throw new HttpError(413, `Documents must be between 1 byte and ${MAX_DOCUMENT_BYTES} bytes.`);
    }

    let sections: ExtractedTextSection[];
    if (mimeType === DOCUMENT_MIME_TYPES.pdf) {
      sections = await extractPdf(buffer);
    } else if (mimeType === DOCUMENT_MIME_TYPES.docx) {
      sections = [{
        text: extractDocxText(await extractDocxXml(buffer)),
        sourceLocator: null,
      }];
    } else if (mimeType === DOCUMENT_MIME_TYPES.txt) {
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
      } catch {
        throw new HttpError(400, "Text documents must use valid UTF-8 encoding.");
      }
      sections = [{ text: normalizePlainText(text), sourceLocator: null }];
    } else {
      throw new HttpError(415, "Only PDF, DOCX, and plain-text documents are supported.");
    }

    const normalizedSections = sections
      .map((section) => ({ ...section, text: normalizePlainText(section.text) }))
      .filter((section) => section.text.length > 0);
    const content = normalizedSections.map((section) => section.text).join("\n\n");
    if (!content) throw new HttpError(400, "Document contains no extractable text.");
    if (content.length > MAX_EXTRACTED_CHARACTERS) {
      throw new HttpError(413, "Extracted document text exceeds the size limit.");
    }
    return { content, sections: normalizedSections };
  }

  normalizeWebsiteContent(input: string): string {
    const content = htmlToPlainText(input);
    if (!content) throw new HttpError(400, "Website content contains no readable text.");
    if (content.length > MAX_EXTRACTED_CHARACTERS) {
      throw new HttpError(413, "Website content exceeds the size limit.");
    }
    return content;
  }
}
