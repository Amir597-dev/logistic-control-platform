import * as argon2 from 'argon2';

import type { Config } from '../../config/env.js';
import { randomToken } from '../../lib/crypto.js';

/**
 * Argon2id password hashing (spec section 4.3). Parameters come from the
 * environment so they can be raised for the production host; the defaults
 * are the OWASP minimum (19 MiB memory, 2 iterations, 1 lane). Hashes made
 * with older parameters are upgraded transparently at the next login.
 */
export class PasswordHasher {
  private dummyHash: Promise<string> | undefined;

  constructor(private readonly config: Config['passwordHashing']) {}

  hash(password: string): Promise<string> {
    return argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: this.config.memoryCostKib,
      timeCost: this.config.timeCost,
      parallelism: this.config.parallelism,
    });
  }

  async verify(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, password);
    } catch {
      // A malformed stored hash must never authenticate anyone.
      return false;
    }
  }

  needsRehash(hash: string): boolean {
    return argon2.needsRehash(hash, {
      memoryCost: this.config.memoryCostKib,
      timeCost: this.config.timeCost,
      parallelism: this.config.parallelism,
    });
  }

  /**
   * Performs a full verification against a throw-away hash so a login for an
   * unknown username takes as long as one for a real account.
   */
  async verifyAgainstDummy(password: string): Promise<false> {
    this.dummyHash ??= this.hash(randomToken());
    await this.verify(await this.dummyHash, password);
    return false;
  }
}
