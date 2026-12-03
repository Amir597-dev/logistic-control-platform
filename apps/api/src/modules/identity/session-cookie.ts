import type { CookieOptions, Request, Response } from 'express';

import type { Config } from '../../config/env.js';

/**
 * Session cookie attributes (spec section 4.2): HttpOnly so scripts cannot
 * read it, Secure outside local development, SameSite=Lax against cross-site
 * request forgery, Path=/ and no Domain so the `__Host-` prefix is valid.
 */
function baseOptions(config: Config['session']): CookieOptions {
  return { httpOnly: true, secure: config.cookieSecure, sameSite: 'lax', path: '/' };
}

export function readSessionCookie(req: Request, config: Config['session']): string | undefined {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const value = cookies?.[config.cookieName];
  return typeof value === 'string' && value.length > 0 && value.length <= 256 ? value : undefined;
}

export function setSessionCookie(
  res: Response,
  config: Config['session'],
  token: string,
  expires: Date,
): void {
  res.cookie(config.cookieName, token, { ...baseOptions(config), expires });
}

export function clearSessionCookie(res: Response, config: Config['session']): void {
  res.clearCookie(config.cookieName, baseOptions(config));
}
