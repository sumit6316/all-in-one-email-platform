import { createServer } from "node:http";
import { createApp } from "./app.ts";
import { env } from "./config/env.ts";
import { prisma } from "./db/prisma.ts";
import { logger } from "./logger.ts";
import { createPrismaFollowUpWorker } from "./modules/follow-ups/follow-up.worker.ts";
import { createPrismaRulesExecutionWorker } from "./modules/rules/rules.execution.worker.ts";

const server = createServer(createApp());
const followUpWorker = createPrismaFollowUpWorker(prisma);
const rulesExecutionWorker = createPrismaRulesExecutionWorker(prisma);
let shuttingDown = false;
followUpWorker.start();
rulesExecutionWorker.start();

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
  await followUpWorker.stop();
  await rulesExecutionWorker.stop();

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
