export interface PipelineEventCursor {
  id: string;
  occurredAt: Date;
}

export interface PipelineEventRecord extends PipelineEventCursor {
  step: string;
  label: string;
  status: "pending" | "running" | "success" | "warning" | "error" | "blocked";
  safeMessage: string | null;
  metadata: unknown;
}

export interface PipelineEventRepository {
  getCursor(tenantId: string, id: string): Promise<PipelineEventCursor | null>;
  listAfter(
    tenantId: string,
    cursor: PipelineEventCursor | null,
    limit: number,
  ): Promise<PipelineEventRecord[]>;
  listRecent(tenantId: string, limit: number): Promise<PipelineEventRecord[]>;
}

export interface PipelineEventDto {
  id: string;
  step: string;
  label: string;
  status: PipelineEventRecord["status"];
  message: string;
  occurredAt: string;
  meta: Record<string, string | number | boolean>;
}
