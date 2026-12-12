import { HEADERS, PaginationMetaSchema } from '@lcs/contracts';
import { z } from 'zod';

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
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ApiRequestOptions<T> {
  readonly method?: Method;
  /** JSON-serialised, or sent as multipart/form-data when it is a FormData (uploads). */
  readonly body?: unknown;
  /** Extra request headers, e.g. Idempotency-Key. */
  readonly headers?: Readonly<Record<string, string>>;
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
  const envelope = await send(path, options);
  if (envelope === undefined) return undefined as T;
  return options.schema ? options.schema.parse(envelope.data) : (envelope.data as T);
}

export interface PageResult<T> {
  readonly items: readonly T[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

/** GET of a paginated list: `{ data: [...], meta: { page, pageSize, total } }`. */
export async function apiRequestPage<T>(
  path: string,
  options: { readonly schema: z.ZodType<T>; readonly signal?: AbortSignal },
): Promise<PageResult<T>> {
  const envelope = await send(path, { signal: options.signal });
  const meta = PaginationMetaSchema.parse(envelope?.meta);
  return {
    items: z.array(options.schema).parse(envelope?.data),
    page: meta.page,
    pageSize: meta.pageSize,
    total: meta.total,
  };
}

/** A file the API returned, e.g. a recorded waybill PDF copy. */
export interface ApiFile {
  readonly blob: Blob;
  /** From Content-Disposition (the UTF-8 name when present). */
  readonly fileName: string | null;
  readonly headers: Headers;
}

/**
 * A JSON request whose successful answer is a file (not the JSON envelope).
 * Errors still arrive as the JSON error envelope and become ApiError.
 */
export async function apiRequestFile(
  path: string,
  options: { readonly method?: Method; readonly body?: unknown; readonly signal?: AbortSignal },
): Promise<ApiFile> {
  const method = options.method ?? 'POST';
  const headers = new Headers({ Accept: 'application/pdf, application/json' });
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
  return {
    blob: await response.blob(),
    fileName: fileNameFrom(response.headers.get('content-disposition')),
    headers: response.headers,
  };
}

/** `filename*=UTF-8''…` when present, else the quoted `filename="…"`. */
export function fileNameFrom(disposition: string | null): string | null {
  if (!disposition) return null;
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (encoded?.[1]) {
    try {
      return decodeURIComponent(encoded[1]);
    } catch {
      // Fall back to the ASCII name.
    }
  }
  const plain = /filename="([^"]*)"/i.exec(disposition);
  return plain?.[1] ?? null;
}

/** Builds `?a=1&b=2` from defined, non-empty values. */
export function queryString(
  params: Readonly<Record<string, string | number | boolean | undefined>>,
) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text === '' ? '' : `?${text}`;
}

async function send(
  path: string,
  options: Omit<ApiRequestOptions<unknown>, 'schema'>,
): Promise<{ data: unknown; meta: unknown } | undefined> {
  const method = options.method ?? 'GET';
  const headers = new Headers({ Accept: 'application/json', ...options.headers });
  const multipart = options.body instanceof FormData;
  // For FormData the browser sets multipart/form-data with its boundary itself.
  if (options.body !== undefined && !multipart) headers.set('Content-Type', 'application/json');
  if (method !== 'GET' && csrfToken !== undefined) headers.set(HEADERS.csrfToken, csrfToken);

  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      headers,
      body:
        options.body === undefined ? null : multipart ? options.body : JSON.stringify(options.body),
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
  if (response.status === 204) return undefined;
  return (await response.json()) as { data: unknown; meta: unknown };
}
