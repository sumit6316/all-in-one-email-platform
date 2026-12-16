import { z } from "zod";

export const systemPauseInputSchema = z.object({
  paused: z.boolean(),
  reason: z.string().trim().max(200).optional(),
}).strict();
