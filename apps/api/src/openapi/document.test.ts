import { describe, expect, it } from 'vitest';

import { buildOpenApiDocument } from './document.js';

describe('buildOpenApiDocument', () => {
  const document = buildOpenApiDocument({
    release: 'test',
    session: {
      secret: 's'.repeat(32),
      idleTimeoutMs: 1,
      absoluteTimeoutMs: 1,
      cookieName: 'lcs_session',
      cookieSecure: false,
    },
  });

  it('documents every Phase 2 endpoint', () => {
    expect(Object.keys(document.paths as object).sort()).toEqual([
      '/auth/change-password',
      '/auth/login',
      '/auth/logout',
      '/auth/me',
      '/health/live',
      '/health/ready',
    ]);
  });

  it('derives request schemas from the shared contracts', () => {
    const serialized = JSON.stringify(document);
    expect(serialized).toContain('"additionalProperties":false');
    expect(serialized).toContain('"minLength":12');
    expect(serialized).not.toContain('$schema');
  });
});
