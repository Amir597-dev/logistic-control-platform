import { PASSWORD_POLICY } from '@lcs/contracts';

/** No look-alike characters (0/O, 1/l/I), so a password read aloud or copied by hand survives. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

/**
 * A random temporary password for an administrator to hand to a user, who
 * must replace it at the first sign-in. Uses the Web Crypto generator with
 * rejection sampling so every character is equally likely.
 */
export function generateTemporaryPassword(
  length = Math.max(16, PASSWORD_POLICY.minLength),
  random: (buffer: Uint8Array) => Uint8Array = (buffer) => crypto.getRandomValues(buffer),
): string {
  const limit = 256 - (256 % ALPHABET.length);
  let result = '';
  while (result.length < length) {
    for (const byte of random(new Uint8Array(length * 2))) {
      if (byte < limit) result += ALPHABET.charAt(byte % ALPHABET.length);
      if (result.length === length) break;
    }
  }
  return result;
}
