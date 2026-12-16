import { z } from "zod";

export const pipelineEventIdSchema = z.string().uuid();
