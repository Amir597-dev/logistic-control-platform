import { normalizeUsername } from '@lcs/contracts';

import type { Clock } from '../lib/clock.js';
import type { PrismaClient } from '../lib/prisma.js';
import type { AuditService } from '../modules/audit/index.js';
import {
  checkPasswordPolicy,
  type LoginThrottleService,
  type PasswordHasher,
  type SessionService,
} from '../modules/identity/index.js';
import { OPERATOR_TRANSACTION_OPTIONS } from './transaction-options.js';

export interface ResetPasswordDeps {
  readonly prisma: PrismaClient;
  readonly hasher: PasswordHasher;
  readonly sessions: SessionService;
  readonly throttle: LoginThrottleService;
  readonly audit: AuditService;
  readonly clock: Clock;
}

export type ResetPasswordResult =
  | { readonly status: 'reset'; readonly userId: string; readonly revokedSessions: number }
  | { readonly status: 'refused'; readonly reason: string };

/**
 * Break-glass password reset, run from the server (never exposed over HTTP).
 * Intended for when nobody can sign in to reset a password in the
 * application, typically the only administrator having forgotten theirs.
 *
 * In one transaction it replaces the password with a temporary one, requires
 * a change at next sign-in and ends every session of the user; it then clears
 * the account's failed-login lockout. The action is audited with the reason
 * given by the operator. Only server access (shell and database credentials)
 * allows running it, which is the control.
 */
export async function resetUserPassword(
  deps: ResetPasswordDeps,
  input: { readonly username: string; readonly temporaryPassword: string; readonly reason: string },
): Promise<ResetPasswordResult> {
  const username = normalizeUsername(input.username);
  const reason = input.reason.trim();
  if (reason.length < 5) {
    return {
      status: 'refused',
      reason: 'Give a reason (at least 5 characters) for the audit trail',
    };
  }

  const user = await deps.prisma.user.findUnique({
    where: { usernameNormalized: username },
    include: { department: { select: { code: true, archivedAt: true } } },
  });
  if (!user) return { status: 'refused', reason: `No user named "${username}" exists` };
  if (user.status !== 'ACTIVE') {
    return {
      status: 'refused',
      reason: 'The account is disabled; an administrator must re-enable it in the application',
    };
  }

  const violations = checkPasswordPolicy(input.temporaryPassword, {
    username,
    displayName: user.displayName,
  });
  if (violations.length > 0) {
    return { status: 'refused', reason: `Password rejected: ${violations.join('; ')}` };
  }

  const passwordHash = await deps.hasher.hash(input.temporaryPassword);
  const now = deps.clock.now();

  const revokedSessions = await deps.prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        mustChangePassword: true,
        passwordChangedAt: now,
        version: { increment: 1 },
      },
    });
    const revoked = await deps.sessions.revokeAllForUser(tx, user.id, 'password_reset');
    await deps.audit.record(
      {
        action: 'user.password.reset',
        entityType: 'user',
        entityId: user.id,
        actor: null,
        changes: {
          mustChangePassword: { from: user.mustChangePassword, to: true },
        },
        metadata: {
          method: 'server-command',
          username,
          department: user.department.code,
          reason,
          revokedSessions: revoked,
        },
      },
      tx,
    );
    return revoked;
  }, OPERATOR_TRANSACTION_OPTIONS);

  await deps.throttle.reset(deps.throttle.accountKey(username));
  return { status: 'reset', userId: user.id, revokedSessions };
}
