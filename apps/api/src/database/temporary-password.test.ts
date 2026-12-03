import { describe, expect, it } from 'vitest';

import { checkPasswordPolicy } from '../modules/identity/index.js';
import { generateTemporaryPassword, TEMPORARY_PASSWORD_ALPHABET } from './temporary-password.js';

describe('generateTemporaryPassword', () => {
  it('produces four dash-separated groups from the unambiguous alphabet', () => {
    const password = generateTemporaryPassword('admin');
    expect(password).toMatch(/^[A-Za-z2-9]{5}(-[A-Za-z2-9]{5}){3}$/);
    for (const char of password.replaceAll('-', '')) {
      expect(TEMPORARY_PASSWORD_ALPHABET).toContain(char);
    }
    for (const lookAlike of ['0', 'O', 'o', '1', 'l', 'I']) {
      expect(TEMPORARY_PASSWORD_ALPHABET).not.toContain(lookAlike);
    }
  });

  it('always satisfies the password policy', () => {
    for (let run = 0; run < 200; run += 1) {
      expect(
        checkPasswordPolicy(generateTemporaryPassword('admin'), { username: 'admin' }),
      ).toEqual([]);
    }
  });

  it('is different every time', () => {
    const generated = new Set(Array.from({ length: 50 }, () => generateTemporaryPassword('admin')));
    expect(generated.size).toBe(50);
  });

  it('regenerates when a candidate would contain the user name', () => {
    // A deterministic picker whose first candidate spells "admin" in its first group.
    const scripted = Array.from('admin').map((char) => TEMPORARY_PASSWORD_ALPHABET.indexOf(char));
    let call = 0;
    const pick = (max: number) => {
      const value = call < scripted.length ? (scripted[call] ?? 0) : (call * 7) % max;
      call += 1;
      return value;
    };
    const password = generateTemporaryPassword('admin', pick);
    expect(password.toLowerCase()).not.toContain('admin');
  });
});
