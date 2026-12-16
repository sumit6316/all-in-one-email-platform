import type { RequestHandler } from "express";
import { HttpError } from "../errors/http-error.ts";
import type { AuthService } from "./auth.service.ts";
import { verifyAccessToken } from "./token-service.ts";

export type Authenticator = Pick<
  AuthService,
  "authenticateSession" | "activeMembership"
>;

export interface AuthenticateOptions {
  validateTenantContext?: boolean;
}

export function authenticate(
  authService: Authenticator,
  options: AuthenticateOptions = {},
): RequestHandler {
  return async (request, _response, next) => {
    const authorization = request.get("authorization");
    const match = authorization ? /^Bearer ([^\s]+)$/.exec(authorization) : null;
    if (!match?.[1]) {
      next(new HttpError(401, "Authentication required"));
      return;
    }

    let claims;
    try {
      claims = await verifyAccessToken(match[1]);
    } catch {
      next(new HttpError(401, "Authentication required"));
      return;
    }

    await authService.authenticateSession(claims.userId, claims.sessionId);
    if (options.validateTenantContext !== false && claims.activeTenantId) {
      await authService.activeMembership(claims.userId, claims.activeTenantId);
    }
    request.authContext = claims;
    next();
  };
}

export function resolveTenantContext(authService: Authenticator): RequestHandler {
  return async (request, _response, next) => {
    const auth = request.authContext;
    if (!auth) {
      next(new HttpError(401, "Authentication required"));
      return;
    }
    if (!auth.activeTenantId) {
      next(new HttpError(403, "Select an active tenant"));
      return;
    }

    try {
      const membership = await authService.activeMembership(auth.userId, auth.activeTenantId);
      request.tenantContext = {
        tenantId: auth.activeTenantId,
        membershipId: membership.id,
        role: membership.role,
      };
      next();
    } catch (error) {
      next(error);
    }
  };
}
