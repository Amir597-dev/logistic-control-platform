import { describe, expect, it } from 'vitest';

import { validateChangePassword } from './change-password-validation';

const valid = {
  currentPassword: 'Temporary pass 2026',
  newPassword: 'Blue river crossing 42',
  confirmPassword: 'Blue river crossing 42',
};

describe('validateChangePassword', () => {
  it('accepts a valid change', () => {
    expect(validateChangePassword(valid, 'admin')).toEqual({});
  });

  it('requires every field', () => {
    expect(
      validateChangePassword(
        { currentPassword: '', newPassword: '', confirmPassword: '' },
        'admin',
      ),
    ).toEqual({
      currentPassword: 'Enter your current password',
      newPassword: 'Enter a new password',
      confirmPassword: 'Enter the new password again',
    });
  });

  it('enforces the minimum length in characters', () => {
    const errors = validateChangePassword(
      { ...valid, newPassword: 'short pass', confirmPassword: 'short pass' },
      'admin',
    );
    expect(errors.newPassword).toBe('Use at least 12 characters');
  });

  it('rejects reusing the current password and including the user name', () => {
    expect(
      validateChangePassword(
        { ...valid, newPassword: valid.currentPassword, confirmPassword: valid.currentPassword },
        'admin',
      ).newPassword,
    ).toBe('Choose a password different from the current one');
    expect(
      validateChangePassword(
        { ...valid, newPassword: 'my Admin password!', confirmPassword: 'my Admin password!' },
        'admin',
      ).newPassword,
    ).toBe('Do not include your user name');
  });

  it('requires the confirmation to match', () => {
    expect(
      validateChangePassword({ ...valid, confirmPassword: 'Blue river crossing 43' }, 'admin')
        .confirmPassword,
    ).toBe('The passwords do not match');
  });
});
