import { z } from "zod";

export const simulateInboundSchema = z.object({
  fromEmail: z.string().trim().email().max(320),
  subject: z.string().trim().max(998),
  body: z.string().max(100_000),
}).strict();
