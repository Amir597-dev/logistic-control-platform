import { describe, expect, it } from 'vitest';

import { ApiError, toApiError } from './api/errors';
import { safeNextPath } from './navigation';

describe('safeNextPath', () => {
  it('keeps same-site paths with query strings', () => {
    expect(safeNextPath('/orders?status=pending')).toBe('/orders?status=pending');
  });

  it('rejects open redirects and malformed values', () => {
    for (const value of [
      '//evil.example',
      'https://evil.example',
      '/\\evil.example',
      'orders',
      '',
      null,
    ]) {
      expect(safeNextPath(value)).toBe('/');
    }
  });

  it('never returns to the login page', () => {
    expect(safeNextPath('/login?next=/x')).toBe('/');
  });
});

describe('toApiError', () => {
  it('maps the API error envelope', async () => {
    const response = new Response(
      JSON.stringify({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'The request contains invalid values',
          fields: { username: 'Required' },
          requestId: 'req-1',
        },
      }),
      { status: 422 },
    );
    const error = await toApiError(response);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.fields).toEqual({ username: 'Required' });
    expect(error.requestId).toBe('req-1');
  });

  it('does not trust unexpected bodies', async () => {
    const error = await toApiError(new Response('<html>Bad gateway</html>', { status: 502 }));
    expect(error.code).toBe('INTERNAL_ERROR');
    expect(error.message).toBe('An unexpected error occurred');
  });

  it('identifies authentication failures', () => {
    expect(new ApiError(401, 'SESSION_EXPIRED', 'x').isAuthenticationError).toBe(true);
    expect(new ApiError(401, 'INVALID_CREDENTIALS', 'x').isAuthenticationError).toBe(false);
  });
});
