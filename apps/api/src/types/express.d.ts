import type { AuthContext } from '../http/auth-context.js';
import type { UploadedFile } from '../http/multipart.js';

declare global {
  namespace Express {
    interface Request {
      /** Correlation identifier, also returned in the X-Request-Id header. */
      requestId: string;
      /** Set by the session middleware when a valid session cookie is presented. */
      auth: AuthContext | undefined;
      /** Set when a session cookie was presented but is expired, revoked or invalid. */
      authFailure: 'SESSION_EXPIRED' | undefined;
      /** Files of a multipart request, set by the `multipartForm` middleware. */
      uploads?: readonly UploadedFile[];
    }
  }
}

export {};
