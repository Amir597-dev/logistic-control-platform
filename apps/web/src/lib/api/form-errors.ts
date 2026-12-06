import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';

import { ApiError } from './errors';

/**
 * Shows the API's field-level messages beside the matching form controls.
 * Returns true when at least one field was marked. `fieldMap` renames API
 * fields that the form names differently (e.g. `salary.amount` →
 * `salaryAmount`).
 */
export function applyFieldErrors<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  fields: readonly Path<T>[],
  fieldMap: Readonly<Record<string, Path<T>>> = {},
): boolean {
  if (!(error instanceof ApiError)) return false;
  let applied = false;
  for (const [apiField, message] of Object.entries(error.fields)) {
    const target = fieldMap[apiField] ?? (apiField as Path<T>);
    if (fields.includes(target)) {
      setError(target, { type: 'server', message });
      applied = true;
    }
  }
  return applied;
}

/** A sentence for the form-level notice, matching the error code. */
export function describeApiError(error: unknown, action = 'The change was not saved'): string {
  if (!(error instanceof ApiError)) return `${action}. An unexpected error occurred.`;
  switch (error.code) {
    case 'VALIDATION_ERROR':
    case 'PASSWORD_POLICY_VIOLATION':
      return Object.keys(error.fields).length > 0 ? 'Check the highlighted fields.' : error.message;
    case 'VERSION_CONFLICT':
      return 'Someone else changed this record after you opened it. It has been reloaded: review it and apply your change again.';
    case 'CONFLICT':
      return error.message;
    case 'FORBIDDEN':
      return 'You do not have permission to do this.';
    case 'NOT_FOUND':
      return 'This record no longer exists.';
    case 'NETWORK_ERROR':
      return `${action}: the server could not be reached. Check the connection and try again.`;
    case 'CSRF_TOKEN_INVALID':
      return 'This page has expired. Reload the page and try again.';
    default:
      return error.requestId
        ? `${action}. Try again shortly (reference ${error.requestId}).`
        : `${action}. Try again shortly.`;
  }
}
