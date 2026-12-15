import { createServer } from "node:http";
import { createApp } from "./app.ts";
import { env } from "./config/env.ts";
import { prisma } from "./db/prisma.ts";
import { logger } from "./logger.ts";

const server = createServer(createApp());
let shuttingDown = false;

server.on("listening", () => {
  logger.info({ host: env.HOST, port: env.PORT }, "API server listening");
});

server.on("error", (error) => {
  logger.error({ err: error }, "API server failed");
  process.exitCode = 1;
});

async function shutdown(signal: NodeJS.Signals) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "Graceful shutdown started");

  const forceCloseTimer = setTimeout(() => {
    logger.warn("Graceful shutdown timed out; closing active connections");
    server.closeAllConnections();
  }, 10_000);
  forceCloseTimer.unref();

  server.close((error) => {
    clearTimeout(forceCloseTimer);
    if (error) {
      logger.error({ err: error }, "API server shutdown failed");
      process.exitCode = 1;
    } else {
      logger.info("API server stopped");
    }

    void prisma.$disconnect()
      .catch((disconnectError: unknown) => {
        logger.error({ err: disconnectError }, "Prisma disconnect failed");
        process.exitCode = 1;
      });
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

server.listen(env.PORT, env.HOST);
