import type { ErrorRequestHandler, RequestHandler } from "express";
import { logger } from "../logger.ts";

export const notFoundHandler: RequestHandler = (request, response) => {
  response.status(404).json({
    error: "Not Found",
    message: `Cannot ${request.method} ${request.originalUrl}`,
  });
};

export const errorHandler: ErrorRequestHandler = (error: unknown, request, response, _next) => {
  const candidate = error as { status?: unknown; statusCode?: unknown; message?: unknown };
  const candidateStatus = candidate.statusCode ?? candidate.status;
  const status =
    typeof candidateStatus === "number" && candidateStatus >= 400 && candidateStatus <= 599
      ? candidateStatus
      : 500;

  if (status >= 500) {
    logger.error({ err: error, requestId: request.id }, "Request failed");
  } else {
    request.log.warn({ err: error, requestId: request.id }, "Request rejected");
  }

  const message =
    status < 500 && typeof candidate.message === "string"
      ? candidate.message
      : "Internal server error";

  response.status(status).json({
    error: status >= 500 ? "Internal Server Error" : "Bad Request",
    message,
  });
};
