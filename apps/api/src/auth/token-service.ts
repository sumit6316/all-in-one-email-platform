import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { env } from "../config/env.ts";

const signingKey = new TextEncoder().encode(env.JWT_ACCESS_SECRET);
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface AccessTokenClaims {
  userId: string;
  sessionId: string;
  activeTenantId: string | null;
}

export interface OpaqueTokenPair {
  refreshToken: string;
  csrfToken: string;
  refreshExpiresAt: Date;
}

export function createOpaqueToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function safeStringEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left, "utf8");
  const rightBytes = Buffer.from(right, "utf8");
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

export function durationSeconds(duration: string): number {
  const match = /^([1-9]\d{0,4})(s|m|h|d)$/.exec(duration);
  if (!match) {
    throw new Error("Invalid configured duration");
  }

  const amount = Number(match[1]);
  const unitSeconds = {
    s: 1,
    m: 60,
    h: 60 * 60,
    d: 24 * 60 * 60,
  }[match[2] as "s" | "m" | "h" | "d"];

  return amount * unitSeconds;
}

export function createRefreshExpiry(now = new Date()): Date {
  return new Date(now.getTime() + durationSeconds(env.REFRESH_TOKEN_EXPIRES_IN) * 1000);
}

export async function createAccessToken(
  userId: string,
  sessionId: string,
  activeTenantId: string | null,
): Promise<string> {
  return new SignJWT({
    sid: sessionId,
    ...(activeTenantId ? { tenantId: activeTenantId } : {}),
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(env.JWT_ISSUER)
    .setAudience(env.JWT_AUDIENCE)
    .setSubject(userId)
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime(env.JWT_ACCESS_EXPIRES_IN)
    .sign(signingKey);
}

export async function verifyAccessToken(token: string): Promise<AccessTokenClaims> {
  const { payload } = await jwtVerify(token, signingKey, {
    algorithms: ["HS256"],
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
  });

  if (
    typeof payload.sub !== "string" ||
    !uuidPattern.test(payload.sub) ||
    typeof payload.sid !== "string" ||
    !uuidPattern.test(payload.sid) ||
    (payload.tenantId !== undefined &&
      (typeof payload.tenantId !== "string" || !uuidPattern.test(payload.tenantId)))
  ) {
    throw new Error("Invalid access token claims");
  }

  return {
    userId: payload.sub,
    sessionId: payload.sid,
    activeTenantId: typeof payload.tenantId === "string" ? payload.tenantId : null,
  };
}

export function createTokenPair(now = new Date()): OpaqueTokenPair {
  return {
    refreshToken: createOpaqueToken(),
    csrfToken: createOpaqueToken(),
    refreshExpiresAt: createRefreshExpiry(now),
  };
}
