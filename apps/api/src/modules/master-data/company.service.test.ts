import { describe, expect, it } from 'vitest';

import { maskAccountNumber } from './company.service.js';

describe('maskAccountNumber', () => {
  it('keeps only the last four characters, ignoring spaces and dashes', () => {
    expect(maskAccountNumber('1000123456789')).toBe('****6789');
    expect(maskAccountNumber('1000 1234-5678 90')).toBe('****7890');
  });
});
