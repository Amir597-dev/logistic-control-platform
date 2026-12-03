import { HEADERS } from '@lcs/contracts';
import type { RequestHandler } from 'express';

import { verifyCsrfToken } from '../../lib/csrf.js';
import { errors } from '../../lib/errors.js';
import { isSafeMethod } from './security.js';

/**
 * Requires a valid X-CSRF-Token header on every state-changing request made
 * with an authenticated session. Unauthenticated requests are left to the
 * route's authentication check. `exemptPaths` contains only the login route,
 * which creates a new session and is protected by the origin check.
 */
export function csrfProtection(secret: string, exemptPaths: readonly string[]): RequestHandler {
  const exempt = new Set(exemptPaths);
  return (req, _res, next) => {
    if (isSafeMethod(req.method) || req.auth === undefined || exempt.has(req.path)) {
      next();
      return;
    }
    const token = req.get(HEADERS.csrfToken);
    if (token === undefined || !verifyCsrfToken(secret, req.auth.sessionId, token)) {
      throw errors.csrfTokenInvalid();
    }
    next();
  };
}
