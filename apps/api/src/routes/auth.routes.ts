import { parseCookie } from "cookie";
import { Router, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { env } from "../config/env.ts";
import { HttpError } from "../errors/http-error.ts";
import { authenticate } from "../auth/auth.middleware.ts";
import { AuthService } from "../auth/auth.service.ts";
import { safeStringEqual } from "../auth/token-service.ts";

const registerSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    email: z.string().trim().email().max(320),
    password: z
      .string()
      .min(12)
      .max(128)
      .refine((value) => Buffer.byteLength(value, "utf8") <= 72, "Password exceeds bcrypt's 72-byte limit"),
    tenantName: z.string().trim().min(1).max(200),
  })
  .strict();

const loginSchema = z
  .object({
    email: z.string().trim().email().max(320),
    password: z
      .string()
      .min(1)
      .max(128)
      .refine((value) => Buffer.byteLength(value, "utf8") <= 72, "Password is invalid"),
  })
  .strict();

const selectTenantSchema = z
  .object({
    tenantId: z.string().uuid(),
  })
  .strict();

function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new HttpError(400, "Invalid request body");
  }
  return parsed.data;
}

function requestCookies(request: Request): Record<string, string> {
  const parsed = parseCookie(request.headers.cookie ?? "");
  const cookies: Record<string, string> = {};
  for (const [name, value] of Object.entries(parsed)) {
    if (value !== undefined) cookies[name] = value;
  }
  return cookies;
}

function requireAllowedOrigin(request: Request): void {
  const origin = request.get("origin");
  if (!origin || !env.CORS_ORIGINS.includes(origin)) {
    throw new HttpError(403, "Request origin denied");
  }
}

function getCsrfToken(request: Request): string {
  const cookieToken = requestCookies(request)[env.AUTH_CSRF_COOKIE_NAME];
  const headerToken = request.get("x-csrf-token");
  if (
    !cookieToken ||
    !headerToken ||
    cookieToken.length > 128 ||
    headerToken.length > 128 ||
    !safeStringEqual(cookieToken, headerToken)
  ) {
    throw new HttpError(403, "Invalid CSRF token");
  }
  return headerToken;
}

function cookieOptions(path: string, httpOnly: boolean) {
  return {
    httpOnly,
    secure: env.AUTH_COOKIE_SECURE,
    sameSite: env.AUTH_COOKIE_SAME_SITE,
    path,
    ...(env.AUTH_COOKIE_DOMAIN ? { domain: env.AUTH_COOKIE_DOMAIN } : {}),
  } as const;
}

function setAuthCookies(response: Response, result: Awaited<ReturnType<AuthService["register"]>>): void {
  response.cookie(env.AUTH_COOKIE_NAME, result.refreshToken, {
    ...cookieOptions(env.AUTH_COOKIE_PATH, true),
    expires: result.refreshExpiresAt,
  });
  response.cookie(env.AUTH_CSRF_COOKIE_NAME, result.csrfToken, {
    ...cookieOptions("/", false),
    expires: result.refreshExpiresAt,
  });
}

function clearAuthCookies(response: Response): void {
  response.clearCookie(env.AUTH_COOKIE_NAME, cookieOptions(env.AUTH_COOKIE_PATH, true));
  response.clearCookie(env.AUTH_CSRF_COOKIE_NAME, cookieOptions("/", false));
}

function createLimiter(limit: number) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_request, response) => {
      response.status(429).json({
        error: "Too Many Requests",
        message: "Too many authentication attempts. Try again later.",
      });
    },
  });
}

function authContext(request: Request) {
  if (!request.authContext) {
    throw new HttpError(401, "Authentication required");
  }
  return request.authContext;
}

export function createAuthRouter(authService: AuthService): Router {
  const router = Router();
  const authenticateUser = authenticate(authService);
  const authenticateForTenantSelection = authenticate(authService, {
    validateTenantContext: false,
  });

  router.post(
    "/register",
    createLimiter(5),
    async (request, response, next) => {
      try {
        requireAllowedOrigin(request);
        const body = parseBody(registerSchema, request.body);
        const result = await authService.register({
          ...body,
          email: body.email.toLowerCase(),
        });
        setAuthCookies(response, result);
        response.setHeader("Cache-Control", "no-store");
        response.status(201).json({
          accessToken: result.accessToken,
          csrfToken: result.csrfToken,
          user: result.user,
          memberships: result.memberships,
          activeTenant: result.activeTenant,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/login",
    createLimiter(10),
    async (request, response, next) => {
      try {
        requireAllowedOrigin(request);
        const body = parseBody(loginSchema, request.body);
        const result = await authService.login({
          ...body,
          email: body.email.toLowerCase(),
        });
        setAuthCookies(response, result);
        response.setHeader("Cache-Control", "no-store");
        response.status(200).json({
          accessToken: result.accessToken,
          csrfToken: result.csrfToken,
          user: result.user,
          memberships: result.memberships,
          activeTenant: result.activeTenant,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/refresh",
    createLimiter(20),
    async (request, response, next) => {
      try {
        requireAllowedOrigin(request);
        const refreshToken = requestCookies(request)[env.AUTH_COOKIE_NAME];
        if (!refreshToken || refreshToken.length > 128) {
          throw new HttpError(401, "Invalid or expired refresh token");
        }
        const csrfToken = getCsrfToken(request);
        const result = await authService.refresh(refreshToken, csrfToken);
        setAuthCookies(response, result);
        response.setHeader("Cache-Control", "no-store");
        response.status(200).json({
          accessToken: result.accessToken,
          csrfToken: result.csrfToken,
          activeTenant: result.activeTenant,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/logout",
    createLimiter(20),
    async (request, response, next) => {
      try {
        requireAllowedOrigin(request);
        const refreshToken = requestCookies(request)[env.AUTH_COOKIE_NAME];
        if (refreshToken) {
          const csrfToken = getCsrfToken(request);
          await authService.logout(refreshToken, csrfToken);
        }
        clearAuthCookies(response);
        response.setHeader("Cache-Control", "no-store");
        response.status(204).end();
      } catch (error) {
        next(error);
      }
    },
  );

  router.get("/me", authenticateUser, async (request, response) => {
    const context = authContext(request);
    response.setHeader("Cache-Control", "no-store");
    response.status(200).json(
      await authService.currentUser(context.userId, context.activeTenantId),
    );
  });

  router.get("/tenants", authenticateUser, async (request, response) => {
    const context = authContext(request);
    response.setHeader("Cache-Control", "no-store");
    response.status(200).json({
      tenants: await authService.tenants(context.userId),
    });
  });

  router.post("/tenant/select", authenticateForTenantSelection, async (request, response, next) => {
    try {
      const context = authContext(request);
      const body = parseBody(selectTenantSchema, request.body);
      const result = await authService.selectTenant(
        context.userId,
        context.sessionId,
        body.tenantId,
      );
      response.setHeader("Cache-Control", "no-store");
      response.status(200).json(result);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
