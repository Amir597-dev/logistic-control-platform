import type { AuthContext } from '../http/auth-context.js';

declare global {
  namespace Express {
    interface Request {
      /** Correlation identifier, also returned in the X-Request-Id header. */
      requestId: string;
      /** Set by the session middleware when a valid session cookie is presented. */
      auth: AuthContext | undefined;
      /** Set when a session cookie was presented but is expired, revoked or invalid. */
      authFailure: 'SESSION_EXPIRED' | undefined;
    }
  }
}

export {};
