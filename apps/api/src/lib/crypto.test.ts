import { describe, expect, it } from 'vitest';

import { hmacSha256, randomToken, safeEqual } from './crypto.js';
import { createCsrfToken, verifyCsrfToken } from './csrf.js';

const SECRET = 'x'.repeat(32);

describe('crypto helpers', () => {
  it('creates distinct URL-safe random tokens', () => {
    const a = randomToken();
    const b = randomToken();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('produces stable keyed digests that depend on the secret', () => {
    expect(hmacSha256(SECRET, 'value')).toBe(hmacSha256(SECRET, 'value'));
    expect(hmacSha256(SECRET, 'value')).not.toBe(hmacSha256('y'.repeat(32), 'value'));
  });

  it('compares strings safely including different lengths', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});

describe('CSRF tokens', () => {
  it('verifies the token for the same session only', () => {
    const token = createCsrfToken(SECRET, 'session-1');
    expect(verifyCsrfToken(SECRET, 'session-1', token)).toBe(true);
    expect(verifyCsrfToken(SECRET, 'session-2', token)).toBe(false);
    expect(verifyCsrfToken(SECRET, 'session-1', '')).toBe(false);
  });
});
