import { randomInt } from 'node:crypto';

import { checkPasswordPolicy } from '../modules/identity/index.js';

/**
 * One-time temporary passwords for the bootstrap and break-glass reset
 * commands. Format: four groups of five characters, e.g. `K7mPq-x2RtN-hW9cF-3vBnZ`.
 *
 *  - 56-character alphabet without look-alikes (0/O/o, 1/l/I), so the password
 *    can be read from a terminal and typed without mistakes;
 *  - 20 random characters, about 116 bits of entropy, chosen with a
 *    cryptographically secure generator;
 *  - always satisfies the password policy (checked, regenerated otherwise).
 *
 * The user must replace it at first sign-in, so it only has to survive the
 * short time between being shown to the administrator and the first login.
 */
export const TEMPORARY_PASSWORD_ALPHABET =
  'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

const GROUPS = 4;
const GROUP_LENGTH = 5;

export function generateTemporaryPassword(
  username: string,
  pick: (max: number) => number = randomInt,
): string {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const groups: string[] = [];
    for (let group = 0; group < GROUPS; group += 1) {
      let chars = '';
      for (let index = 0; index < GROUP_LENGTH; index += 1) {
        chars += TEMPORARY_PASSWORD_ALPHABET[pick(TEMPORARY_PASSWORD_ALPHABET.length)] ?? '';
      }
      groups.push(chars);
    }
    const candidate = groups.join('-');
    if (checkPasswordPolicy(candidate, { username }).length === 0) return candidate;
  }
  throw new Error('Could not generate a temporary password that satisfies the password policy');
}
