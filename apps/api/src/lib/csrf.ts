import { hmacSha256, safeEqual } from './crypto.js';

/**
 * Anti-CSRF tokens (spec section 4.2) use the synchroniser-token pattern
 * without extra storage: the token is an HMAC of the server-side session id.
 * It changes whenever the session changes (login, password change) and cannot
 * be computed without CSRF_SECRET.
 */
export function createCsrfToken(secret: string, sessionId: string): string {
  return hmacSha256(secret, `csrf:${sessionId}`);
}

export function verifyCsrfToken(secret: string, sessionId: string, candidate: string): boolean {
  return safeEqual(createCsrfToken(secret, sessionId), candidate);
}
