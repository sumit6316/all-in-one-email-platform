import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { after, before, test } from "node:test";
import type { Server } from "node:http";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL ??= "postgresql://test:test@localhost/test";
process.env.DIRECT_URL ??= "postgresql://test:test@localhost/test";
process.env.JWT_ACCESS_SECRET ??= randomBytes(32).toString("base64url");

let createApp: typeof import("../src/app.ts").createApp;

let server: Server;
let baseUrl: string;

before(async () => {
  ({ createApp } = await import("../src/app.ts"));
  server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Test server did not bind to a TCP address.");
  }
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (!server.listening) return;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

test("GET /api/health returns status and an ISO timestamp", async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  const body: unknown = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(Object.keys(body as object).sort(), ["status", "timestamp"]);
  assert.equal((body as { status: string }).status, "ok");

  const timestamp = (body as { timestamp: string }).timestamp;
  assert.equal(new Date(timestamp).toISOString(), timestamp);
});

test("GET /api/health/db returns connected when the database check succeeds", async () => {
  const mockServer = createApp(async () => true).listen(0, "127.0.0.1");
  await once(mockServer, "listening");
  const address = mockServer.address();
  assert.ok(address && typeof address !== "string");

  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/health/db`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      status: "ok",
      database: "connected",
    });
  } finally {
    await new Promise<void>((resolve, reject) => {
      mockServer.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test("GET /api/health/db returns a safe unavailable response when the database check fails", async () => {
  const mockServer = createApp(async () => {
    throw new Error("internal database credentials and details must not escape");
  }).listen(0, "127.0.0.1");
  await once(mockServer, "listening");
  const address = mockServer.address();
  assert.ok(address && typeof address !== "string");

  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/health/db`);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      status: "unavailable",
      database: "disconnected",
    });
  } finally {
    await new Promise<void>((resolve, reject) => {
      mockServer.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test("unknown paths return a JSON 404", async () => {
  const response = await fetch(`${baseUrl}/api/not-implemented`);
  const body = (await response.json()) as { error: string; message: string };

  assert.equal(response.status, 404);
  assert.equal(body.error, "Not Found");
  assert.equal(body.message, "Cannot GET /api/not-implemented");
});
