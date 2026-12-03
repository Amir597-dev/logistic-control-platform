import { PASSWORD_POLICY } from '@lcs/contracts';

/**
 * Password rules from spec section 4.3: minimum 12 characters and rejection
 * of common passwords. There are deliberately no composition rules. The list
 * below is a small built-in baseline of common passwords that satisfy the
 * length rule; it can be replaced by a larger local list later without code
 * changes elsewhere.
 */
const COMMON_PASSWORDS: ReadonlySet<string> = new Set([
  '000000000000',
  '111111111111',
  '123123123123',
  '123456789012',
  '1234567890ab',
  '1q2w3e4r5t6y',
  'aaaaaaaaaaaa',
  'abc123456789',
  'abcdefghijkl',
  'addisababa12',
  'admin1234567',
  'adminadmin12',
  'administrator',
  'changeme1234',
  'ethiopia1234',
  'iloveyou1234',
  'letmein12345',
  'passw0rd1234',
  'password1234',
  'password123!',
  'password12345',
  'qwerty123456',
  'qwertyuiop12',
  'qwertyuiopas',
  'welcome12345',
]);

export interface PasswordContext {
  readonly username: string;
  readonly displayName?: string;
}

/** Returns human-readable violations; an empty list means the password is acceptable. */
export function checkPasswordPolicy(password: string, context: PasswordContext): string[] {
  const violations: string[] = [];
  // NIST SP 800-63B: each Unicode code point counts as one character.
  const length = Array.from(password).length;
  const lower = password.toLowerCase();

  if (length < PASSWORD_POLICY.minLength) {
    violations.push(`Use at least ${PASSWORD_POLICY.minLength} characters`);
  }
  if (length > PASSWORD_POLICY.maxLength) {
    violations.push(`Use at most ${PASSWORD_POLICY.maxLength} characters`);
  }
  if (password.trim().length === 0 || new Set(password).size === 1) {
    violations.push('Do not repeat a single character');
  }
  if (COMMON_PASSWORDS.has(lower)) {
    violations.push('This password is too common');
  }
  const username = context.username.trim().toLowerCase();
  if (username.length >= 3 && lower.includes(username)) {
    violations.push('Do not include your username');
  }
  const displayName = context.displayName?.trim().toLowerCase();
  if (displayName !== undefined && displayName.length >= 4 && lower.includes(displayName)) {
    violations.push('Do not include your name');
  }
  return violations;
}
