import { HEADERS } from '@lcs/contracts';
import type { z } from 'zod';

import { ApiError, NETWORK_ERROR_MESSAGE, toApiError } from './errors';

/**
 * The single typed API client for browser code (spec section 8.2).
 *  - same-origin requests to /api/v1 with the session cookie;
 *  - the CSRF token is attached to every state-changing request;
 *  - responses are unwrapped from `{ data, meta }` and optionally validated
 *    against the shared contract schema;
 *  - failures become ApiError; an expired session notifies listeners so the
 *    application can clear cached data and return to the login page.
 */
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export interface ApiRequestOptions<T> {
  readonly method?: Method;
  readonly body?: unknown;
  readonly schema?: z.ZodType<T>;
  readonly signal?: AbortSignal;
}

let csrfToken: string | undefined;
const unauthenticatedListeners = new Set<(error: ApiError) => void>();

/** Stores the CSRF token returned by /auth/login, /auth/me or /auth/change-password. */
export function setCsrfToken(token: string | undefined): void {
  csrfToken = token;
}

export function onUnauthenticated(listener: (error: ApiError) => void): () => void {
  unauthenticatedListeners.add(listener);
  return () => {
    unauthenticatedListeners.delete(listener);
  };
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions<T> = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const headers = new Headers({ Accept: 'application/json' });
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  if (method !== 'GET' && csrfToken !== undefined) headers.set(HEADERS.csrfToken, csrfToken);

  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      headers,
      body: options.body === undefined ? null : JSON.stringify(options.body),
      credentials: 'same-origin',
      cache: 'no-store',
      signal: options.signal ?? null,
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new ApiError(0, 'NETWORK_ERROR', NETWORK_ERROR_MESSAGE);
  }

  if (!response.ok) {
    const error = await toApiError(response);
    if (error.isAuthenticationError) {
      for (const listener of unauthenticatedListeners) listener(error);
    }
    throw error;
  }
  if (response.status === 204) return undefined as T;

  const envelope = (await response.json()) as { data: unknown };
  return options.schema ? options.schema.parse(envelope.data) : (envelope.data as T);
}
