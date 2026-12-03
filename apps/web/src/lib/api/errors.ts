import { ApiErrorBodySchema, type ErrorCode } from '@lcs/contracts';

export type ClientErrorCode = ErrorCode | 'NETWORK_ERROR';

/**
 * Error raised by the API client. `code` is the stable API error code;
 * `fields` carries per-field messages for forms; `requestId` lets support staff
 * find the matching server log line.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ClientErrorCode,
    message: string,
    readonly fields: Readonly<Record<string, string>> = {},
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** True when the user must sign in again. */
  get isAuthenticationError(): boolean {
    return this.code === 'UNAUTHENTICATED' || this.code === 'SESSION_EXPIRED';
  }
}

export const NETWORK_ERROR_MESSAGE =
  'The server could not be reached. Your changes were not saved. Check the connection and try again.';

/** Converts a non-2xx response into an ApiError without trusting its shape. */
export async function toApiError(response: Response): Promise<ApiError> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = undefined;
  }
  const parsed = ApiErrorBodySchema.safeParse(payload);
  if (parsed.success) {
    const { code, message, fields, requestId } = parsed.data.error;
    return new ApiError(response.status, code, message, fields ?? {}, requestId);
  }
  return new ApiError(
    response.status,
    response.status >= 500 ? 'INTERNAL_ERROR' : 'MALFORMED_REQUEST',
    'An unexpected error occurred',
    {},
    response.headers.get('x-request-id') ?? undefined,
  );
}
