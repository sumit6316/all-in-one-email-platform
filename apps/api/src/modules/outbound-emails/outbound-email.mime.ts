import { HttpError } from "../../errors/http-error.ts";

const EMAIL_PATTERN =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;
const MESSAGE_ID_PATTERN = /^<[^<>\r\n\x00-\x1f\x7f]+>$/;

export interface ReplyHeaders {
  messageId: string;
  references?: string;
}

export function outboundRfcMessageId(
  outboundMessageId: string,
  senderEmail: string,
): string {
  const domain = safeEmail(senderEmail).split("@")[1];
  if (
    !/^[0-9a-f-]{36}$/i.test(outboundMessageId) ||
    !domain ||
    domain.length > 253
  ) {
    throw new HttpError(409, "The outbound message identity is invalid.");
  }
  return `<outbound.${outboundMessageId}@${domain}>`;
}

function safeEmail(value: string): string {
  const email = value.trim().toLowerCase();
  if (
    email.length > 320 ||
    !EMAIL_PATTERN.test(email) ||
    /[\r\n\x00-\x1f\x7f]/.test(email)
  ) {
    throw new HttpError(409, "A valid email address is required to send this reply.");
  }
  return email;
}

function safeHeader(value: string): string {
  if (/[\r\n\x00-\x1f\x7f]/.test(value)) {
    throw new HttpError(409, "The approved reply contains invalid header data.");
  }
  return value;
}

function encodeSubject(subject: string): string {
  const value = safeHeader(subject.trim());
  if (!value) throw new HttpError(409, "The approved reply has no subject.");
  const chunks: string[] = [];
  let chunk = "";
  let chunkBytes = 0;
  for (const character of value) {
    const bytes = Buffer.byteLength(character, "utf8");
    if (chunk && chunkBytes + bytes > 42) {
      chunks.push(chunk);
      chunk = "";
      chunkBytes = 0;
    }
    chunk += character;
    chunkBytes += bytes;
  }
  if (chunk) chunks.push(chunk);
  return chunks
    .map(
      (part) =>
        `=?UTF-8?B?${Buffer.from(part, "utf8").toString("base64")}?=`,
    )
    .join("\r\n ");
}

function parseMessageIds(value: string | undefined): string[] {
  if (!value) return [];
  const ids = value
    .split(/\s+/)
    .filter((entry) => entry.length <= 250 && MESSAGE_ID_PATTERN.test(entry))
    .slice(-20);
  const selected: string[] = [];
  let totalLength = 0;
  for (const id of ids.reverse()) {
    if (totalLength + id.length + 1 > 900) break;
    selected.unshift(id);
    totalLength += id.length + 1;
  }
  return selected;
}

function foldTokens(name: string, value: string): string {
  const tokens = value.split(/\s+/).filter(Boolean);
  let line = `${name}:`;
  const lines: string[] = [];
  for (const token of tokens) {
    if (line.length + token.length + 1 > 78 && line.length > name.length + 1) {
      lines.push(line);
      line = ` ${token}`;
    } else {
      line += ` ${token}`;
    }
  }
  lines.push(line);
  return lines.join("\r\n");
}

function wrapBase64(value: string): string {
  return value.match(/.{1,76}/g)?.join("\r\n") ?? "";
}

export function buildReplyMime(input: {
  from: string;
  to: string;
  subject: string;
  bodyText: string;
  rfcMessageId: string;
  replyHeaders: ReplyHeaders;
}): string {
  const from = safeEmail(input.from);
  const to = safeEmail(input.to);
  const rfcMessageId = safeHeader(input.rfcMessageId);
  const inReplyTo = safeHeader(input.replyHeaders.messageId.trim());
  if (
    rfcMessageId.length > 250 ||
    !MESSAGE_ID_PATTERN.test(rfcMessageId) ||
    inReplyTo.length > 250 ||
    !MESSAGE_ID_PATTERN.test(inReplyTo)
  ) {
    throw new HttpError(409, "The original Gmail message is missing reply-thread metadata.");
  }
  const references = [
    ...parseMessageIds(input.replyHeaders.references),
    inReplyTo,
  ].slice(-20);
  while (references.length > 1 && references.join(" ").length > 900) {
    references.shift();
  }
  const body = input.bodyText.replace(/\r\n|\r|\n/g, "\r\n");
  if (
    input.subject.length > 998 ||
    input.bodyText.length > 12_000 ||
    !body.trim() ||
    body.includes("\0")
  ) {
    throw new HttpError(409, "The approved reply is invalid or exceeds supported limits.");
  }
  const headers = [
    `From: ${from}`,
    `To: ${to}`,
    foldTokens("Subject", encodeSubject(input.subject)),
    `Message-ID: ${rfcMessageId}`,
    `In-Reply-To: ${inReplyTo}`,
    foldTokens("References", references.join(" ")),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
  ];
  const mime = `${headers.join("\r\n")}\r\n\r\n${wrapBase64(
    Buffer.from(body, "utf8").toString("base64"),
  )}\r\n`;
  return Buffer.from(mime, "utf8").toString("base64url");
}

export function getHeader(
  headers: Array<{ name: string; value: string }> | undefined,
  name: string,
): string | undefined {
  return headers?.find((header) => header.name.toLowerCase() === name.toLowerCase())
    ?.value;
}
