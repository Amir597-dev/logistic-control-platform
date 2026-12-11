import { z } from 'zod';

/**
 * Stable, machine-readable error codes returned by the API (spec section 7.2).
 * The browser relies on these codes, never on message text.
 */
export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'MALFORMED_REQUEST',
  'UNAUTHENTICATED',
  'SESSION_EXPIRED',
  'INVALID_CREDENTIALS',
  'PASSWORD_CHANGE_REQUIRED',
  'PASSWORD_POLICY_VIOLATION',
  'FORBIDDEN',
  'CSRF_TOKEN_INVALID',
  'ORIGIN_NOT_ALLOWED',
  'NOT_FOUND',
  'CONFLICT',
  'VERSION_CONFLICT',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
  'SERVICE_UNAVAILABLE',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];
export const ErrorCodeSchema = z.enum(ERROR_CODES);

export const ResponseMetaSchema = z.object({
  requestId: z.string(),
});
export type ResponseMeta = z.infer<typeof ResponseMetaSchema>;

/** Error envelope: `{ "error": { code, message, fields?, requestId } }`. */
export const ApiErrorBodySchema = z.object({
  error: z.object({
    code: ErrorCodeSchema,
    message: z.string(),
    fields: z.record(z.string(), z.string()).optional(),
    requestId: z.string(),
  }),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBodySchema>;

/** Success envelope: `{ "data": T, "meta": { requestId } }`. */
export function dataEnvelope<T extends z.ZodType>(data: T) {
  return z.object({ data, meta: ResponseMetaSchema });
}

export interface DataEnvelope<T> {
  data: T;
  meta: ResponseMeta;
}

/** Pagination rules from spec section 7.4: default 25, maximum 100. */
export const PAGINATION = {
  defaultPageSize: 25,
  maxPageSize: 100,
} as const;

export const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION.maxPageSize)
    .default(PAGINATION.defaultPageSize),
});
export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;

export const PaginationMetaSchema = ResponseMetaSchema.extend({
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
});
export type PaginationMeta = z.infer<typeof PaginationMetaSchema>;

/** Paginated list envelope: `{ data: T[], meta: { requestId, page, pageSize, total } }`. */
export function pageEnvelope<T extends z.ZodType>(item: T) {
  return z.object({ data: z.array(item), meta: PaginationMetaSchema });
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

/** HTTP header names shared by the web client and the API. */
export const HEADERS = {
  requestId: 'x-request-id',
  csrfToken: 'x-csrf-token',
  /** Duplicate-submission protection for posting requests (spec section 7.5). */
  idempotencyKey: 'idempotency-key',
  /** Set to `true` on a response that repeats the result of an earlier identical request. */
  idempotentReplayed: 'idempotent-replayed',
} as const;

/** Idempotency keys: 8-200 letters, digits, `-`, `_`, `.` or `:` (for example a UUID). */
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,200}$/;

/**
 * Session cookie names. The `__Host-` prefix is used whenever the cookie is
 * Secure (staging and production); browsers then refuse the cookie unless it
 * is Secure, has Path=/ and no Domain attribute.
 */
export const SESSION_COOKIE_NAMES = {
  secure: '__Host-lcs_session',
  insecure: 'lcs_session',
} as const;
