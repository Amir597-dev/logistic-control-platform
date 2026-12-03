import type { RequestHandler } from 'express';

import type { Config } from '../../config/env.js';
import { clearSessionCookie, readSessionCookie } from './session-cookie.js';
import type { SessionService } from './session.service.js';

/**
 * Resolves the session cookie on every request. A valid session sets
 * `req.auth`; an expired or revoked one clears the cookie and marks the
 * request so protected routes answer SESSION_EXPIRED (the web application
 * then returns the user to the login page). Routes decide whether
 * authentication is required.
 */
export function authenticate(sessions: SessionService, config: Config['session']): RequestHandler {
  return async (req, res, next) => {
    const token = readSessionCookie(req, config);
    if (token === undefined) {
      next();
      return;
    }
    const result = await sessions.validate(token);
    if (result.status === 'valid') {
      req.auth = result.auth;
    } else {
      req.authFailure = 'SESSION_EXPIRED';
      clearSessionCookie(res, config);
    }
    next();
  };
}
