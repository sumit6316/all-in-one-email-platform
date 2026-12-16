import type { RequestHandler } from "express";
import { HttpError } from "../errors/http-error.ts";

export function getConfiguredPermissions(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((permission) => typeof permission === "string")) {
    return [];
  }

  return value;
}

export function authorize(...permissions: string[]): RequestHandler {
  return (request, _response, next) => {
    const role = request.tenantContext?.role;
    if (!role || role.systemRole || !role.tenantId || role.tenantId !== request.tenantContext?.tenantId) {
      next(new HttpError(403, "Permission denied"));
      return;
    }

    const configured = getConfiguredPermissions(role.permissions);
    if (permissions.length === 0 || !permissions.every((permission) => configured.includes(permission))) {
      next(new HttpError(403, "Permission denied"));
      return;
    }

    next();
  };
}

export function requirePermission(permission: string): RequestHandler {
  return authorize(permission);
}
