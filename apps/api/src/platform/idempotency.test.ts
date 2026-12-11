import { describe, expect, it } from 'vitest';

import { requestFingerprint } from './idempotency.js';

describe('requestFingerprint', () => {
  it('ignores key order and undefined values', () => {
    expect(requestFingerprint({ a: 1, b: { c: [1, 2], d: undefined } })).toBe(
      requestFingerprint({ b: { c: [1, 2] }, a: 1 }),
    );
  });

  it('changes when any value changes', () => {
    expect(requestFingerprint({ a: 1, b: [1, 2] })).not.toBe(
      requestFingerprint({ a: 1, b: [2, 1] }),
    );
    expect(requestFingerprint({ a: '1' })).not.toBe(requestFingerprint({ a: 1 }));
    expect(requestFingerprint({ a: null })).not.toBe(requestFingerprint({}));
  });
});
