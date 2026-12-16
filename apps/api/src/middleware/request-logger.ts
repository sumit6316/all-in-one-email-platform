
import { randomUUID } from "node:crypto";
import { pinoHttp } from "pino-http";
import { logger } from "../logger.ts";

export function requestUrlForLogging(url: string | undefined): string | undefined {
  return url?.split("?", 1)[0];
}

export const requestLogger = pinoHttp({
  logger,

  genReqId: (_request, response) => {
    const requestId = randomUUID();
    response.setHeader("x-request-id", requestId);
    return requestId;
  },

  serializers: {
    req: (request) => {
      if (!request) {
        return {};
      }

      return {
        id: request.id,
        method: request.method,
        url: requestUrlForLogging(request.url),
        remoteAddress: request.socket?.remoteAddress,
      };
    },

    res: (response) => {
      if (!response) {
        return {};
      }

      return {
        statusCode: response.statusCode,
      };
    },
  },

  customLogLevel: (_request, response, error) => {
    if (error || (response?.statusCode ?? 0) >= 500) {
      return "error";
    }

    if ((response?.statusCode ?? 0) >= 400) {
      return "warn";
    }

    return "info";
  },
});
