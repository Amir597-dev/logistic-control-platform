import type { ErrorCode } from '@lcs/contracts';

export interface AppErrorOptions {
  /** Field-level messages shown beside form controls. */
  readonly fields?: Readonly<Record<string, string>>;
  /** Extra response headers, for example Retry-After. */
  readonly headers?: Readonly<Record<string, string>>;
  readonly cause?: unknown;
}

/**
 * An expected failure with a stable code, HTTP status and a message that is
 * safe to show to users. Anything that is not an AppError is treated as an
 * unexpected failure and answered with a generic INTERNAL_ERROR.
 */
export class AppError extends Error {
  readonly fields: Readonly<Record<string, string>> | undefined;
  readonly headers: Readonly<Record<string, string>> | undefined;

  constructor(
    readonly code: ErrorCode,
    readonly status: number,
    message: string,
    options: AppErrorOptions = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'AppError';
    this.fields = options.fields;
    this.headers = options.headers;
  }
}

export const errors = {
  validation: (fields: Readonly<Record<string, string>>) =>
    new AppError('VALIDATION_ERROR', 422, 'The request contains invalid values', { fields }),

  malformedRequest: () =>
    new AppError('MALFORMED_REQUEST', 400, 'The request body could not be read'),

  unauthenticated: () => new AppError('UNAUTHENTICATED', 401, 'Sign in to continue'),

  sessionExpired: () =>
    new AppError('SESSION_EXPIRED', 401, 'Your session has expired. Sign in again'),

  invalidCredentials: () =>
    new AppError('INVALID_CREDENTIALS', 401, 'Invalid username or password'),

  passwordChangeRequired: () =>
    new AppError(
      'PASSWORD_CHANGE_REQUIRED',
      403,
      'You must change your password before continuing',
    ),

  passwordPolicy: (fields: Readonly<Record<string, string>>) =>
    new AppError(
      'PASSWORD_POLICY_VIOLATION',
      422,
      'The new password does not meet the password policy',
      { fields },
    ),

  forbidden: () =>
    new AppError('FORBIDDEN', 403, 'You do not have permission to perform this action'),

  csrfTokenInvalid: () =>
    new AppError(
      'CSRF_TOKEN_INVALID',
      403,
      'The request could not be verified. Refresh the page and try again',
    ),

  originNotAllowed: () =>
    new AppError('ORIGIN_NOT_ALLOWED', 403, 'The request origin is not allowed'),

  notFound: () => new AppError('NOT_FOUND', 404, 'The requested resource was not found'),

  conflict: (
    message = 'The request conflicts with existing data',
    fields?: Readonly<Record<string, string>>,
  ) => new AppError('CONFLICT', 409, message, fields ? { fields } : {}),

  versionConflict: () =>
    new AppError(
      'VERSION_CONFLICT',
      409,
      'This record was changed by someone else. Reload it and apply your changes again',
    ),

  payloadTooLarge: () => new AppError('PAYLOAD_TOO_LARGE', 413, 'The request is too large'),

  unsupportedMediaType: () =>
    new AppError('UNSUPPORTED_MEDIA_TYPE', 415, 'The request content type is not supported'),

  rateLimited: (retryAfterSeconds: number) =>
    new AppError('RATE_LIMITED', 429, 'Too many attempts. Try again later', {
      headers: { 'Retry-After': String(Math.max(1, Math.ceil(retryAfterSeconds))) },
    }),

  internal: (cause?: unknown) =>
    new AppError('INTERNAL_ERROR', 500, 'An unexpected error occurred', { cause }),

  serviceUnavailable: (cause?: unknown) =>
    new AppError(
      'SERVICE_UNAVAILABLE',
      503,
      'The service is temporarily unavailable. Try again shortly',
      { cause },
    ),
} as const;
