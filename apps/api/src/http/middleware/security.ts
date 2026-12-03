import cors from 'cors';
import type { RequestHandler } from 'express';
import helmet from 'helmet';

import { HEADERS } from '@lcs/contracts';

import { errors } from '../../lib/errors.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function isSafeMethod(method: string): boolean {
  return SAFE_METHODS.has(method);
}

/**
 * Security headers for a JSON-only API. The web application sets its own
 * Content Security Policy; the API forbids every resource type and framing.
 */
export function securityHeaders(): RequestHandler {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'no-referrer' },
  });
}

/** API responses contain private business data and must never be cached. */
export function noStore(): RequestHandler {
  return (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  };
}

/**
 * Cross-origin access is disabled by default because production serves the
 * web application and API from one origin. Explicit origins can be allowed
 * for deployments that cannot use the same-origin pattern.
 */
export function corsPolicy(allowedOrigins: readonly string[]): RequestHandler | undefined {
  if (allowedOrigins.length === 0) return undefined;
  return cors({
    origin: [...allowedOrigins],
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    allowedHeaders: ['content-type', HEADERS.csrfToken, HEADERS.requestId],
    exposedHeaders: [HEADERS.requestId, 'retry-after'],
    maxAge: 600,
  });
}

/**
 * Rejects state-changing requests sent by a browser from an untrusted origin.
 * Browsers attach `Origin` to cross-origin and same-origin POST/PATCH/DELETE
 * requests; requests without Origin or Referer come from non-browser clients
 * and remain subject to session and CSRF-token checks.
 */
export function originCheck(allowedOrigins: readonly string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return (req, _res, next) => {
    if (isSafeMethod(req.method)) {
      next();
      return;
    }
    const origin = req.get('origin');
    if (origin !== undefined) {
      if (!allowed.has(origin)) throw errors.originNotAllowed();
      next();
      return;
    }
    const referer = req.get('referer');
    if (referer !== undefined && !allowed.has(originOf(referer))) {
      throw errors.originNotAllowed();
    }
    next();
  };
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return 'invalid';
  }
}
