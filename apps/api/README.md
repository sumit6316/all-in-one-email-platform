# Backend API

Standalone Express + TypeScript backend package for the All-in-One Email Platform. It is intentionally not an npm workspace member; install and run it from `apps/api` without changing the frontend package.

## Requirements

- Node.js 22.x
- npm 10 or later

## Setup

```sh
cd apps/api
npm install
```

Copy `.env.example` to `.env` and adjust values for your local environment. The example contains only safe local-development defaults.

Generate the Prisma 7 client after dependencies are installed:

```sh
npm run prisma:generate
```

Start the development server with automatic TypeScript reload:

```sh
npm run dev
```

The default server listens on `http://127.0.0.1:5000`. The existing Vite frontend runs on `http://localhost:5173`, which is the default allowed browser origin. Set `VITE_API_URL=http://127.0.0.1:5000` in the frontend's local environment when testing backend mode. No frontend files or API contracts are changed by this package.

## Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `NODE_ENV` | `development` | Runtime environment: `development`, `test`, or `production`. |
| `HOST` | `127.0.0.1` | Address on which the HTTP server listens. |
| `PORT` | `5000` | HTTP port, from 1 to 65535. |
| `CORS_ORIGINS` | `http://localhost:5173` | Comma-separated HTTP(S) origins allowed by CORS. |
| `LOG_LEVEL` | `info` | Pino log level: `fatal`, `error`, `warn`, `info`, `debug`, `trace`, or `silent`. |
| `JWT_ACCESS_SECRET` | None | Required signing secret for access tokens; use at least 32 characters of cryptographically random data. |
| `JWT_ACCESS_EXPIRES_IN` | `15m` | Access-token lifetime, expressed as a positive duration such as `15m` or `1h`. |
| `JWT_ISSUER` | `all-in-one-email-api` | JWT issuer claim expected during verification. |
| `JWT_AUDIENCE` | `all-in-one-email-web` | JWT audience claim expected during verification. |
| `REFRESH_TOKEN_EXPIRES_IN` | `30d` | Refresh-session lifetime. |
| `AUTH_COOKIE_NAME` | `aio_refresh` | Name of the HttpOnly refresh-token cookie. |
| `AUTH_CSRF_COOKIE_NAME` | `aio_csrf` | Name of the readable CSRF cookie paired with the `X-CSRF-Token` header. |
| `AUTH_COOKIE_DOMAIN` | None | Optional cookie domain; omit for host-only cookies. |
| `AUTH_COOKIE_PATH` | `/api/auth` | Path for the HttpOnly refresh cookie. |
| `AUTH_COOKIE_SECURE` | `false` | Set to `true` for HTTPS; required in production and with `SameSite=None`. |
| `AUTH_COOKIE_SAME_SITE` | `lax` | Cookie policy: `lax`, `strict`, or `none`. |
| `BCRYPT_ROUNDS` | `12` | bcrypt work factor, from 10 to 15. |
| `DATABASE_URL` | None | Neon pooled PostgreSQL connection URL used by the runtime through `@prisma/adapter-neon`. Required. |
| `DIRECT_URL` | None | Neon direct (non-pooled) PostgreSQL connection URL used only by Prisma CLI and migrations. Required. |

Configuration is loaded from `apps/api/.env` and validated with Zod before the app starts. Invalid values stop startup with a message identifying the invalid setting. Set `HOST=0.0.0.0` only when the server must accept connections beyond the local machine.

Generate `JWT_ACCESS_SECRET` locally with a cryptographically secure random generator. Do not reuse database credentials or commit secrets.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run the TypeScript server with Node.js 22 watch mode and built-in type stripping. |
| `npm run build` | Compile `src` to Node.js ESM in `dist`. |
| `npm start` | Run the compiled production server. |
| `npm run typecheck` | Typecheck application and test sources without emitting files. |
| `npm test` | Run the Node.js test-runner tests with built-in TypeScript type stripping. |
| `npm run db:check` | Run a read-only `SELECT 1` connectivity check against Neon using the runtime Prisma/Neon configuration. |
| `npm run prisma:validate` | Validate `prisma/schema.prisma` and `prisma.config.ts` without connecting or changing the database. |
| `npm run prisma:generate` | Generate the custom Prisma 7 client in `src/generated/prisma`. |
| `npm run prisma:migrate -- --name <name>` | Create and apply a migration after explicit database-migration approval. This command is not run automatically. |

Production-style local run:

```sh
npm run build
npm start
```

## Database connectivity verification

After configuring `DATABASE_URL` in `apps/api/.env`, run:

```sh
npm run db:check
```

This executes a read-only `SELECT 1` through the existing Prisma Neon adapter and prints only success or failure. It does not create or modify database objects or contents.

## Prisma setup

Prisma 7 uses the `prisma-client` generator and a custom ESM output directory at `src/generated/prisma`. The runtime uses `DATABASE_URL` with Neon serverless pooling through `@prisma/adapter-neon`. The Prisma CLI uses `DIRECT_URL` from `prisma.config.ts` for migrations and other database operations.

No application domain models are included in this foundation phase. The initial schema contains the Prisma client and PostgreSQL datasource configuration only.

Migration workflow:

```sh
npm run prisma:validate
npm run prisma:generate
npm run prisma:migrate -- --name <migration_name>
```

Do not run migration commands until the exact migration has been explained and explicitly approved. Migrations may change database state. Never run `prisma migrate reset` or destructive database commands.

## Architecture

- `src/config/env.ts` loads package-local dotenv configuration and validates environment values.
- `src/app.ts` constructs an Express application, applies Helmet, request logging, CORS, and bounded JSON parsing, then mounts the health route and centralized 404/error handlers.
- `src/server.ts` binds the HTTP server and handles `SIGINT`/`SIGTERM` graceful shutdown.
- `src/middleware/request-logger.ts` uses Pino HTTP logging with request IDs and avoids logging authorization or cookie headers.
- `src/middleware/error-handler.ts` returns JSON errors compatible with frontend error extraction (`message` and `error`).
- `src/routes/health.routes.ts` implements the liveness and database readiness endpoints.
- `src/routes/auth.routes.ts` exposes the authentication and tenant-selection endpoints; persistence is isolated behind `src/auth/auth.repository.ts`.

There are no product-domain database models or placeholder business routes. Prisma and Neon connectivity are configured, and the auth schema includes user password hashes and refresh sessions. Redis/BullMQ, LangGraph.js, Gemini, and product API endpoints remain outside this phase.

## Authentication and authorization

The full endpoint behavior, request/response shapes, cookie/CSRF requirements, role mapping, default-deny policy, and security notes are documented in [docs/AUTHENTICATION_AND_AUTHORIZATION.md](../../docs/AUTHENTICATION_AND_AUTHORIZATION.md).

Authentication endpoints are mounted under `/api/auth`:

- `POST /register`, `POST /login`, `POST /refresh`, and `POST /logout`
- `GET /me` and `GET /tenants` (Bearer access token required)
- `POST /tenant/select` (Bearer access token and an active tenant membership required)

Registration and login require an allowed `Origin`. Refresh and logout additionally require the CSRF cookie and matching `X-CSRF-Token` header. Refresh tokens are only returned in HttpOnly cookies; do not copy them into application storage or logs.

The auth schema has not been applied to a database. This repository currently has no Prisma migration history, so a migration baseline must be agreed before deploying these schema changes. Do not run `prisma migrate` or `db push` against a database until the migration has been reviewed and explicitly approved.

## Health endpoint

`GET /api/health`

Successful response (`200 OK`):

```json
{
  "status": "ok",
  "timestamp": "2026-12-15T08:50:00.000Z"
}
```

`timestamp` is generated per request as a UTC ISO-8601 timestamp. Unknown routes return `404` JSON, while unhandled server errors return `500` JSON without exposing internal error details.

`GET /api/health/db`

Returns `200 OK` with:

```json
{
  "status": "ok",
  "database": "connected"
}
```

or `503 Service Unavailable` with:

```json
{
  "status": "unavailable",
  "database": "disconnected"
}
```

The database endpoint does not expose connection strings, credentials, or internal database error details.

## Security precautions

- Keep `apps/api/.env` and all `.env.*` files except `.env.example` out of Git.
- Never commit Neon credentials or print connection strings.
- The repository's `.gitignore` ignores `.env` and environment-specific `.env.*` files.
- Use separate database credentials for development and production where possible.
- Prefer the Neon pooled `DATABASE_URL` for runtime queries and direct `DIRECT_URL` only for migration/CLI operations.
