import type { RequestHandler } from "express";
import { HttpError } from "../../errors/http-error.ts";
import { PipelineEventService } from "./pipeline-events.service.ts";
import type { PipelineEventCursor } from "./pipeline-events.types.ts";

const POLL_INTERVAL_MS = 2_000;
const HEARTBEAT_INTERVAL_MS = 15_000;
const MAX_BATCHES_PER_POLL = 5;

export class PipelineEventController {
  private readonly service: PipelineEventService;

  constructor(service: PipelineEventService) {
    this.service = service;
  }

  stream: RequestHandler = async (request, response) => {
    const tenantId = request.tenantContext?.tenantId;
    if (!tenantId) throw new HttpError(403, "Select an active tenant.");
    const header = request.get("last-event-id");
    const initialCursor = await this.service.cursor(tenantId, header);

    response.status(200);
    response.set({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    response.flushHeaders();

    let cursor: PipelineEventCursor | null = initialCursor;
    let stopped = false;
    let timer: NodeJS.Timeout | undefined;
    let heartbeat: NodeJS.Timeout | null = null;
    const writeEvents = (events: Awaited<ReturnType<PipelineEventService["initial"]>>) => {
      for (const event of events) {
        response.write(`id: ${event.id}\nevent: PIPELINE_TRACE\ndata: ${JSON.stringify(event)}\n\n`);
        cursor = { id: event.id, occurredAt: new Date(event.occurredAt) };
      }
    };
    const cleanup = () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      if (heartbeat) clearInterval(heartbeat);
    };
    heartbeat = setInterval(() => {
      if (!stopped && !response.writableEnded) response.write(": heartbeat\n\n");
    }, HEARTBEAT_INTERVAL_MS);
    response.on("close", cleanup);

    try {
      writeEvents(await this.service.initial(tenantId, cursor));
    } catch (error) {
      cleanup();
      response.end();
      request.log.error({ err: error }, "Pipeline event stream initialization failed");
      return;
    }

    const poll = async () => {
      if (stopped || response.writableEnded) return;
      try {
        let batches = 0;
        while (batches < MAX_BATCHES_PER_POLL && !stopped) {
          const events = cursor
            ? await this.service.after(tenantId, cursor, 100)
            : await this.service.afterStart(tenantId, 100);
          if (events.length === 0) break;
          writeEvents(events);
          batches += 1;
          if (events.length < 100) break;
        }
      } catch (error) {
        request.log.error({ err: error }, "Pipeline event stream polling failed");
        cleanup();
        response.end();
        return;
      }
      if (!stopped) timer = setTimeout(() => { void poll(); }, POLL_INTERVAL_MS);
    };
    timer = setTimeout(() => { void poll(); }, POLL_INTERVAL_MS);
  };
}
