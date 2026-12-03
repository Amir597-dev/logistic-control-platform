import { SESSION_COOKIE_NAMES } from '@lcs/contracts';
import { type NextRequest, NextResponse } from 'next/server';

/**
 * Fast pre-check before rendering (Next.js 16 "proxy", formerly middleware).
 * It only looks for the presence of a session cookie and sends visitors
 * without one to the login page. It is not a security boundary: protected
 * layouts confirm the session with the API, and the API authorises every
 * request itself.
 */
const PUBLIC_PATHS = new Set(['/login']);

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const hasSessionCookie =
    request.cookies.has(SESSION_COOKIE_NAMES.secure) ||
    request.cookies.has(SESSION_COOKIE_NAMES.insecure);

  if (!hasSessionCookie && !PUBLIC_PATHS.has(pathname)) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = '/login';
    loginUrl.search = '';
    if (pathname !== '/') loginUrl.searchParams.set('next', `${pathname}${search}`);
    return NextResponse.redirect(loginUrl);
  }
  return NextResponse.next();
}

export const config = {
  // Skip API calls, Next.js assets and static files.
  matcher: ['/((?!api/|_next/static|_next/image|favicon.ico|robots.txt).*)'],
};
