import type { Request, RequestHandler } from 'express';
import { pinoHttp } from 'pino-http';

import type { Logger } from '../../lib/logger.js';

/**
 * One structured log line per request (spec section 14.1): method, path
 * without query string, status, duration, request id and user id. Headers and
 * bodies are not logged. Health probes are excluded to keep logs useful.
 */
export function requestLogger(logger: Logger): RequestHandler {
  return pinoHttp({
    logger,
    genReqId: (req) => (req as Request).requestId,
    autoLogging: {
      ignore: (req) => (req.url ?? '').startsWith('/api/v1/health'),
    },
    customProps: (req) => {
      const request = req as Request;
      return { requestId: request.requestId, userId: request.auth?.user.id };
    },
    customLogLevel: (_req, res, error) => {
      if (error || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },
    customSuccessMessage: (req, res) =>
      `${req.method ?? ''} ${pathOnly(req.url)} ${res.statusCode}`,
    customErrorMessage: (req, res) => `${req.method ?? ''} ${pathOnly(req.url)} ${res.statusCode}`,
    serializers: {
      req: (req: { method?: string; url?: string; remoteAddress?: string }) => ({
        method: req.method,
        path: pathOnly(req.url),
        remoteAddress: req.remoteAddress,
      }),
      res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
    },
  });
}

function pathOnly(url: string | undefined): string {
  return (url ?? '').split('?')[0] ?? '';
}
