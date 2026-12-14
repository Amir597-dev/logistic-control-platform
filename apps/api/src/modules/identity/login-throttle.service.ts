import type { Config } from '../../config/env.js';
import type { Clock } from '../../lib/clock.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { lockedUntil, type ThrottlePolicy } from './login-throttle-policy.js';

const ACCOUNT_PREFIX = 'account:';

export interface ThrottleKey {
  readonly key: string;
  readonly policy: ThrottlePolicy;
}

/**
 * Database-backed login throttle. Counters live in PostgreSQL, so the limits
 * hold across API restarts and across several API instances.
 */
export class LoginThrottleService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly config: Config['loginThrottle'],
    private readonly clock: Clock,
  ) {}

  accountKey(normalizedUsername: string): ThrottleKey {
    return {
      key: `${ACCOUNT_PREFIX}${normalizedUsername}`,
      policy: this.policy(this.config.accountFailureThreshold),
    };
  }

  keysFor(normalizedUsername: string, ipAddress: string | undefined): ThrottleKey[] {
    const keys = [this.accountKey(normalizedUsername)];
    if (ipAddress) {
      keys.push({ key: `ip:${ipAddress}`, policy: this.policy(this.config.ipFailureThreshold) });
    }
    return keys;
  }

  /** The latest unlock time across the given keys, or undefined when none is locked. */
  async lockedUntil(keys: readonly ThrottleKey[]): Promise<Date | undefined> {
    const now = this.clock.now();
    const records = await this.prisma.loginThrottle.findMany({
      where: { key: { in: keys.map((k) => k.key) } },
    });
    let latest: Date | undefined;
    for (const record of records) {
      const key = keys.find((k) => k.key === record.key);
      if (!key) continue;
      const until = lockedUntil(record, key.policy, now);
      if (until && (!latest || until > latest)) latest = until;
    }
    return latest;
  }

  /** Atomically counts one failure per key, restarting counters older than the window. */
  async recordFailure(keys: readonly ThrottleKey[]): Promise<void> {
    const now = this.clock.now();
    const windowStart = new Date(now.getTime() - this.config.failureWindowMs);
    for (const { key } of keys) {
      await this.prisma.$executeRaw`
        INSERT INTO "login_throttles" ("key", "failure_count", "first_failure_at", "last_failure_at")
        VALUES (${key}, 1, ${now}, ${now})
        ON CONFLICT ("key") DO UPDATE SET
          "failure_count" = CASE
            WHEN "login_throttles"."last_failure_at" < ${windowStart} THEN 1
            ELSE "login_throttles"."failure_count" + 1
          END,
          "first_failure_at" = CASE
            WHEN "login_throttles"."last_failure_at" < ${windowStart} THEN EXCLUDED."first_failure_at"
            ELSE "login_throttles"."first_failure_at"
          END,
          "last_failure_at" = EXCLUDED."last_failure_at"`;
    }
  }

  /** Normalised usernames whose account counter locks sign-in now (admin dashboard). */
  async lockedAccounts(): Promise<string[]> {
    const now = this.clock.now();
    const policy = this.policy(this.config.accountFailureThreshold);
    const records = await this.prisma.loginThrottle.findMany({
      where: {
        key: { startsWith: ACCOUNT_PREFIX },
        lastFailureAt: { gte: new Date(now.getTime() - this.config.failureWindowMs) },
      },
    });
    return records
      .filter((record) => lockedUntil(record, policy, now) !== undefined)
      .map((record) => record.key.slice(ACCOUNT_PREFIX.length));
  }

  async reset(key: ThrottleKey): Promise<void> {
    await this.prisma.loginThrottle.deleteMany({ where: { key: key.key } });
  }

  /** Housekeeping: removes counters that can no longer cause a lockout. */
  async purgeStale(): Promise<number> {
    const cutoff = new Date(
      this.clock.now().getTime() - Math.max(this.config.failureWindowMs, this.config.lockoutMaxMs),
    );
    const result = await this.prisma.loginThrottle.deleteMany({
      where: { lastFailureAt: { lt: cutoff } },
    });
    return result.count;
  }

  private policy(threshold: number): ThrottlePolicy {
    return {
      threshold,
      lockoutBaseMs: this.config.lockoutBaseMs,
      lockoutMaxMs: this.config.lockoutMaxMs,
      failureWindowMs: this.config.failureWindowMs,
    };
  }
}
