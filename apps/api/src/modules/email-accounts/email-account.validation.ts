import { z } from "zod";

export const emailAccountIdSchema = z.string().uuid();

export const googleOAuthCallbackSchema = z
  .object({
    state: z.string().min(40).max(100),
    code: z.string().max(4096).optional(),
    error: z.string().max(100).optional(),
    error_description: z.string().max(500).optional(),
    error_uri: z.string().max(1000).optional(),
    scope: z.string().max(2000).optional(),
    authuser: z.string().max(100).optional(),
    prompt: z.string().max(100).optional(),
    hd: z.string().max(255).optional(),
    iss: z.string().max(255).optional(),
  })
  .strict();
