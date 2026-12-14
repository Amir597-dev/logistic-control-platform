import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';

import type { Config } from '../../config/env.js';
import { errors } from '../../lib/errors.js';

/**
 * Coarse per-IP request limits (spec section 10). Counters are held in
 * process memory, so with several API instances each instance enforces its
 * own limit. Login brute-force protection does not rely on this: it uses the
 * database-backed account and IP throttle in the identity module.
 */
export function apiRateLimiter(config: Config['rateLimit']): RequestHandler {
  return rateLimit({
    windowMs: config.windowMs,
    limit: config.maxRequests,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, _res, next, options) => {
      next(errors.rateLimited(options.windowMs / 1000));
    },
  });
}

/** Tighter limit applied only to the login endpoint. */
export function loginRateLimiter(config: Config['rateLimit']): RequestHandler {
  return rateLimit({
    windowMs: config.loginWindowMs,
    limit: config.loginMaxRequests,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, _res, next, options) => {
      next(errors.rateLimited(options.windowMs / 1000));
    },
  });
}

/** Tighter limit for document uploads, which carry up to several megabytes each. */
export function uploadRateLimiter(config: Config['rateLimit']): RequestHandler {
  return rateLimit({
    windowMs: config.windowMs,
    limit: config.uploadMaxRequests,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, _res, next, options) => {
      next(errors.rateLimited(options.windowMs / 1000));
    },
  });
}

/** Tighter limit for report prints and exports, which read and render whole reports. */
export function reportRateLimiter(config: Config['rateLimit']): RequestHandler {
  return rateLimit({
    windowMs: config.windowMs,
    limit: config.reportMaxRequests,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, _res, next, options) => {
      next(errors.rateLimited(options.windowMs / 1000));
    },
  });
}
