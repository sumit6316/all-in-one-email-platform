import { HttpError } from "../../errors/http-error.ts";
import type {
  PipelineEventCursor,
  PipelineEventDto,
  PipelineEventRecord,
  PipelineEventRepository,
} from "./pipeline-events.types.ts";
import { pipelineEventIdSchema } from "./pipeline-events.validation.ts";

const META_FIELDS = new Set(["intent", "sentiment", "urgency", "confidence", "promptVersion"]);

function safeText(value: string): string {
  return value
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[redacted]")
    .replace(/\b(?:Bearer\s+)?[A-Za-z0-9_-]{32,}\.[A-Za-z0-9_-]{16,}\b/g, "[redacted]")
    .slice(0, 500);
}

function safeMetadata(value: unknown): Record<string, string | number | boolean> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, string | number | boolean> = {};
  for (const [key, field] of Object.entries(value)) {
    if (!META_FIELDS.has(key)) continue;
    if (typeof field === "string" && field.length <= 80) result[key] = safeText(field);
    else if (typeof field === "number" && Number.isFinite(field)) result[key] = field;
    else if (typeof field === "boolean") result[key] = field;
  }
  return result;
}

function toDto(record: PipelineEventRecord): PipelineEventDto {
  return {
    id: record.id,
    step: safeText(record.step),
    label: safeText(record.label),
    status: record.status,
    message: safeText(record.safeMessage ?? record.label),
    occurredAt: record.occurredAt.toISOString(),
    meta: safeMetadata(record.metadata),
  };
}

export class PipelineEventService {
  private readonly repository: PipelineEventRepository;

  constructor(repository: PipelineEventRepository) {
    this.repository = repository;
  }

  async cursor(tenantId: string, input: string | undefined): Promise<PipelineEventCursor | null> {
    if (!input) return null;
    const parsed = pipelineEventIdSchema.safeParse(input);
    if (!parsed.success) throw new HttpError(400, "Invalid Last-Event-ID.");
    const cursor = await this.repository.getCursor(tenantId, parsed.data);
    if (!cursor) throw new HttpError(400, "Last-Event-ID is not available in this tenant.");
    return cursor;
  }

  async initial(tenantId: string, cursor: PipelineEventCursor | null) {
    const events = cursor
      ? await this.repository.listAfter(tenantId, cursor, 100)
      : await this.repository.listRecent(tenantId, 100);
    return events.map(toDto);
  }

  async after(tenantId: string, cursor: PipelineEventCursor, limit = 100) {
    const events = await this.repository.listAfter(tenantId, cursor, limit);
    return events.map(toDto);
  }

  async afterStart(tenantId: string, limit = 100) {
    const events = await this.repository.listAfter(tenantId, null, limit);
    return events.map(toDto);
  }
}
