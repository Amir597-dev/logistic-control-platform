import { randomUUID } from 'node:crypto';

import { HEADERS } from '@lcs/contracts';
import type { RequestHandler } from 'express';

/** Accept an incoming correlation id only when it is short and harmless to log. */
const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{8,128}$/;

export function requestId(): RequestHandler {
  return (req, res, next) => {
    const incoming = req.get(HEADERS.requestId);
    req.requestId =
      incoming !== undefined && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
    req.auth = undefined;
    req.authFailure = undefined;
    res.setHeader(HEADERS.requestId, req.requestId);
    next();
  };
}
