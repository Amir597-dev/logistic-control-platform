/**
 * Progressive lockout for failed logins (IAM 06, spec section 4.3).
 *
 * Failures are counted per key (one key for the username, one for the client
 * IP address). Below the key's threshold nothing happens. From the threshold
 * on, each additional failure doubles the lockout, starting at `lockoutBaseMs`
 * and capped at `lockoutMaxMs`. Counters reset after `failureWindowMs` without
 * a failure. The same rule applies to unknown usernames, so responses do not
 * reveal whether an account exists.
 */
export interface ThrottlePolicy {
  readonly threshold: number;
  readonly lockoutBaseMs: number;
  readonly lockoutMaxMs: number;
  readonly failureWindowMs: number;
}

export interface ThrottleRecord {
  readonly failureCount: number;
  readonly lastFailureAt: Date;
}

/** Number of failures that still count at `now` (zero once the window has passed). */
export function activeFailures(record: ThrottleRecord, windowMs: number, now: Date): number {
  return now.getTime() - record.lastFailureAt.getTime() > windowMs ? 0 : record.failureCount;
}

export function lockoutDurationMs(failures: number, policy: ThrottlePolicy): number {
  if (failures < policy.threshold) return 0;
  const doublings = Math.min(failures - policy.threshold, 30);
  return Math.min(policy.lockoutBaseMs * 2 ** doublings, policy.lockoutMaxMs);
}

/** Returns the instant the key unlocks, or undefined when it is not locked. */
export function lockedUntil(
  record: ThrottleRecord,
  policy: ThrottlePolicy,
  now: Date,
): Date | undefined {
  const duration = lockoutDurationMs(activeFailures(record, policy.failureWindowMs, now), policy);
  if (duration === 0) return undefined;
  const until = new Date(record.lastFailureAt.getTime() + duration);
  return until.getTime() > now.getTime() ? until : undefined;
}
