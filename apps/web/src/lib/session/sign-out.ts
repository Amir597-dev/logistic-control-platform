import { apiRequest, setCsrfToken } from '../api/client';
import { ApiError } from '../api/errors';

/**
 * Ends the current session (POST /api/v1/auth/logout, which revokes it on the
 * server and clears the cookie), then loads the login page with a full page
 * navigation so no protected data stays in memory.
 *
 * If the session had already ended, the user is simply taken to the login
 * page. Any other failure (for example, the server cannot be reached) is
 * re-thrown so the caller can tell the user they are still signed in.
 */
export async function signOut(): Promise<void> {
  try {
    await apiRequest('/auth/logout', { method: 'POST' });
  } catch (error) {
    if (!(error instanceof ApiError && error.isAuthenticationError)) throw error;
  }
  setCsrfToken(undefined);
  // A full page load (not router.push) on purpose: see the comment above.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign('/login?reason=signed-out');
}
