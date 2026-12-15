import { Router } from "express";
import { checkDatabaseHealth } from "../db/health.ts";

export function createHealthRouter(
  databaseHealthCheck: () => Promise<boolean> = checkDatabaseHealth,
) {
  const router = Router();

  router.get("/", (_request, response) => {
    response.status(200).json({
      status: "ok",
      timestamp: new Date().toISOString(),
    });
  });

  router.get("/db", async (_request, response) => {
    try {
      const healthy = await databaseHealthCheck();
      if (!healthy) {
        response.status(503).json({
          status: "unavailable",
          database: "disconnected",
        });
        return;
      }

      response.status(200).json({
        status: "ok",
        database: "connected",
      });
    } catch {
      response.status(503).json({
        status: "unavailable",
        database: "disconnected",
      });
    }
  });

  return router;
}

export const healthRouter = createHealthRouter();
