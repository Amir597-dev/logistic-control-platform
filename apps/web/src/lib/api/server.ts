import 'server-only';

import { type AuthSession, AuthSessionSchema, dataEnvelope, HEADERS } from '@lcs/contracts';
import { cookies, headers } from 'next/headers';
import { cache } from 'react';

import { serverEnv } from '../env.server';

const SessionResponseSchema = dataEnvelope(AuthSessionSchema);

/**
 * Resolves the current session on the server by asking the API, which remains
 * the only authority on authentication. Returns null when the visitor is not
 * signed in or the session has ended. The client IP and user agent are
 * forwarded so the API's audit trail records the real browser.
 */
export const getServerSession = cache(fetchServerSession);

/** Memoised per request by `cache`, so nested layouts and pages ask the API once. */
async function fetchServerSession(): Promise<AuthSession | null> {
  const cookieStore = await cookies();
  const cookieHeader = cookieStore.toString();
  if (cookieHeader.length === 0) return null;

  const incoming = await headers();
  const forwarded: Record<string, string> = {};
  for (const name of ['x-forwarded-for', 'user-agent', HEADERS.requestId]) {
    const value = incoming.get(name);
    if (value !== null) forwarded[name] = value;
  }

  const response = await fetch(`${serverEnv.API_INTERNAL_URL}/api/v1/auth/me`, {
    headers: { ...forwarded, cookie: cookieHeader, accept: 'application/json' },
    cache: 'no-store',
  });
  if (response.status === 401) return null;
  if (!response.ok) {
    throw new Error(`Session lookup failed with HTTP ${response.status}`);
  }
  return SessionResponseSchema.parse(await response.json()).data;
}
