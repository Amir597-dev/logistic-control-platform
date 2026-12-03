import { describe, expect, it } from 'vitest';

import { checkPasswordPolicy } from './password-policy.js';

const context = { username: 'abebe.k', displayName: 'Abebe Kebede' };

describe('checkPasswordPolicy', () => {
  it('accepts a long passphrase', () => {
    expect(checkPasswordPolicy('Blue river crossing 42', context)).toEqual([]);
  });

  it('rejects passwords shorter than 12 characters', () => {
    expect(checkPasswordPolicy('Short1!', context).join()).toContain('at least 12');
  });

  it('counts characters, not UTF-16 code units', () => {
    // 11 emoji are 22 code units but only 11 characters.
    expect(checkPasswordPolicy('🚚'.repeat(11), context).join()).toContain('at least 12');
  });

  it('rejects common passwords regardless of case', () => {
    expect(checkPasswordPolicy('Password1234', context).join()).toContain('too common');
  });

  it('rejects a single repeated character', () => {
    expect(checkPasswordPolicy('zzzzzzzzzzzzzz', context).join()).toContain('repeat');
  });

  it('rejects passwords containing the username or name', () => {
    expect(checkPasswordPolicy('my-abebe.k-password', context).join()).toContain('username');
    expect(checkPasswordPolicy('hello abebe kebede!!', context).join()).toContain('name');
  });
});
