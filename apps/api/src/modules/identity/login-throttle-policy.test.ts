import { describe, expect, it } from 'vitest';

import { activeFailures, lockedUntil, lockoutDurationMs } from './login-throttle-policy.js';

const policy = {
  threshold: 5,
  lockoutBaseMs: 30_000,
  lockoutMaxMs: 900_000,
  failureWindowMs: 30 * 60_000,
};
const now = new Date('2026-12-02T12:00:00.000Z');
const secondsAgo = (seconds: number) => new Date(now.getTime() - seconds * 1000);

describe('login throttle policy', () => {
  it('does not lock below the threshold', () => {
    expect(lockoutDurationMs(4, policy)).toBe(0);
    expect(lockedUntil({ failureCount: 4, lastFailureAt: now }, policy, now)).toBeUndefined();
  });

  it('doubles the lockout for each failure after the threshold, up to the cap', () => {
    expect(lockoutDurationMs(5, policy)).toBe(30_000);
    expect(lockoutDurationMs(6, policy)).toBe(60_000);
    expect(lockoutDurationMs(7, policy)).toBe(120_000);
    expect(lockoutDurationMs(10, policy)).toBe(900_000);
    expect(lockoutDurationMs(500, policy)).toBe(900_000);
  });

  it('locks until the last failure plus the lockout duration', () => {
    const until = lockedUntil({ failureCount: 6, lastFailureAt: secondsAgo(10) }, policy, now);
    expect(until?.toISOString()).toBe(new Date(now.getTime() + 50_000).toISOString());
  });

  it('unlocks once the lockout has elapsed', () => {
    expect(
      lockedUntil({ failureCount: 5, lastFailureAt: secondsAgo(31) }, policy, now),
    ).toBeUndefined();
  });

  it('forgets failures after the window', () => {
    expect(
      activeFailures(
        { failureCount: 9, lastFailureAt: secondsAgo(31 * 60) },
        policy.failureWindowMs,
        now,
      ),
    ).toBe(0);
    expect(
      lockedUntil({ failureCount: 50, lastFailureAt: secondsAgo(31 * 60) }, policy, now),
    ).toBeUndefined();
  });
});
