# Authentication and Authorization

This document describes the authentication foundation in `apps/api`. It does not define product-domain permissions or replace the approved product/API contract.

## Routes

All routes are mounted under `/api/auth`.

| Method and path | Authentication | Behavior |
| --- | --- | --- |
| `POST /register` | Allowed `Origin` | Creates a user, a tenant, a tenant-owned `owner` role, an active membership, and a refresh session. Returns `201`. |
| `POST /login` | Allowed `Origin` | Verifies the normalized email, password, and active account status. Returns a generic `401` on invalid credentials. |
| `POST /refresh` | Allowed `Origin`, refresh cookie, CSRF cookie and matching `X-CSRF-Token` | Rotates the refresh session and returns a new access token. Reuse of a revoked refresh token revokes its token family. |
| `POST /logout` | Allowed `Origin`; CSRF validation when a refresh cookie is present | Revokes the current refresh session and clears both auth cookies. |
| `GET /me` | Bearer access token | Returns the current user, active memberships, and active tenant context. |
| `GET /tenants` | Bearer access token | Returns the user's active tenant memberships. |
| `POST /tenant/select` | Bearer access token | Selects a tenant only when the user has an active membership in it; returns a replacement access token with that tenant context. |

Registration accepts `{ "name", "email", "password", "tenantName" }`. Login accepts `{ "email", "password" }`. Tenant selection accepts `{ "tenantId" }`. Request schemas reject unknown fields. Passwords must be 12–128 characters and at most 72 UTF-8 bytes for bcrypt.

Responses do not include password hashes, refresh-token values, or session token hashes. Registration/login responses include an access token, CSRF token, user, memberships, and active tenant. Refresh returns the access token, CSRF token, and active tenant. The refresh token is delivered only in an HttpOnly cookie.

## Token and cookie handling

- Access tokens are HS256 JWTs with configured issuer, audience, and expiry. Verification pins the algorithm and validates those claims.
- JWTs contain user/session identity and optional active-tenant context, not role names or permissions. Each protected request verifies that the referenced session belongs to the subject, is unrevoked and unexpired, and belongs to an active user. A supplied tenant context is independently checked against active membership and tenant state.
- Refresh tokens are opaque, random values. Only SHA-256 token hashes are persisted.
- Each refresh session stores its own CSRF token hash. The refresh and CSRF tokens rotate together.
- The refresh cookie is HttpOnly and scoped to `AUTH_COOKIE_PATH`; the CSRF cookie is readable by the browser and scoped to `/`. Unsafe cookie-authenticated operations require an allowed `Origin` and a matching CSRF cookie/header pair.
- Auth responses set `Cache-Control: no-store`. Auth endpoints have rate limits.
- Production requires `AUTH_COOKIE_SECURE=true`; `SameSite=None` also requires Secure cookies.

## Database concurrency behavior

- Refresh rotation uses a conditional update of the current session (`revokedAt IS NULL`, unexpired, matching token and user) as the single-winner claim. Only the winner creates a successor, then links it to the old session, all in one transaction. A failed transaction rolls back both changes. A transaction conflict is returned as a temporary authentication failure. If two requests overlap, the losing request is rejected without revoking the winner; a later request that observes the old token already revoked is treated as confirmed reuse and revokes the active family.
- Tenant selection validates an active session and the active membership, tenant, and tenant-owned role in one PostgreSQL `Serializable` transaction before updating the session's active tenant. Serialization conflicts fail closed as a temporary authentication failure; the operation can be retried by the client.
- PostgreSQL integration behavior has not been exercised. There is no dedicated `AUTH_TEST_DATABASE_URL` or migrated auth test schema configured, and this work did not connect to any database. The test suite uses a mock repository, so it does not prove PostgreSQL locking, serialization, or rollback behavior.

## Tenant roles and authorization policy

Registration creates a tenant-owned role named `owner` with an empty permissions array. The approved role-name mapping is:

| Product role | Stored role |
| --- | --- |
| owner | `owner` |
| administrator | `admin` |
| manager | `operator` |
| member | `viewer` |

The mapping documents the agreed naming relationship; this implementation does not implicitly grant roles or permissions based on those names. Authorization is **default deny**: a permission check succeeds only when the tenant role's `permissions` JSON value is an array containing the exact required permission string. Empty, malformed, missing, or differently shaped permission data denies access.

The permission-key catalog and role-to-permission matrix have not been approved or implemented. Do not assign permissions until that policy is specified. The current registration flow gives the initial owner role no permission keys, so product actions requiring explicit permissions remain denied.

## Environment configuration

Configure these values in `apps/api/.env`; never commit that file:

| Variable | Purpose |
| --- | --- |
| `JWT_ACCESS_SECRET` | HS256 signing secret, at least 32 characters. Use a securely generated secret and keep it outside source control. |
| `JWT_ACCESS_EXPIRES_IN` | Access-token expiry (default `15m`). |
| `JWT_ISSUER`, `JWT_AUDIENCE` | JWT issuer/audience expectations (defaults are package-specific). |
| `REFRESH_TOKEN_EXPIRES_IN` | Refresh-session expiry (default `30d`). |
| `AUTH_COOKIE_NAME`, `AUTH_CSRF_COOKIE_NAME` | Cookie names. |
| `AUTH_COOKIE_DOMAIN`, `AUTH_COOKIE_PATH` | Optional cookie domain and refresh-cookie path. |
| `AUTH_COOKIE_SECURE`, `AUTH_COOKIE_SAME_SITE` | Secure and SameSite policy; production requires Secure. |
| `CORS_ORIGINS` | Comma-separated allowed browser origins; auth origin checks use this allowlist. |
| `BCRYPT_ROUNDS` | bcrypt work factor (10–15, default `12`). |
| `DATABASE_URL`, `DIRECT_URL` | Runtime pooled URL and Prisma CLI direct URL respectively. |

The Zod environment parser does not print environment values. Do not log passwords, tokens, cookies, connection strings, or secret values.

## Database and migration status

The Prisma schema adds `User.passwordHash` and `RefreshSession`. No Prisma migration directory/history currently exists. These changes are therefore **schema-only** and are not deployed to Neon or any other database. Choose and review the migration baseline before applying schema changes. Do not use `prisma migrate`, `prisma db push`, or destructive database commands without explicit approval.

## Current limitations and decisions

- Email verification and password reset are not implemented. Registration activates the new account immediately; decide whether verification is required before production.
- The permission catalog and role/permission matrix require product approval. The implementation intentionally grants nothing implicitly.
- There is no separate API for managing memberships or role assignments.
- Auth route tests use a mock repository and do not require a live database. Database concurrency and migration behavior still need an approved integration environment and schema migration.
