import { type ChangePasswordRequest, type LoginRequest, normalizeUsername } from '@lcs/contracts';

import type { AuthContext, RequestMeta } from '../../http/auth-context.js';
import type { Clock } from '../../lib/clock.js';
import { errors } from '../../lib/errors.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { type AuditService, diffFields } from '../audit/index.js';
import type { LoginThrottleService } from './login-throttle.service.js';
import type { PasswordHasher } from './password-hasher.js';
import { checkPasswordPolicy } from './password-policy.js';
import type { SessionService } from './session.service.js';

export interface SignedInSession {
  /** Raw session token for the cookie. Never logged, never stored. */
  readonly token: string;
  readonly auth: AuthContext;
}

type LoginFailureReason =
  | 'unknown_user'
  | 'wrong_password'
  | 'account_disabled'
  | 'department_archived';

interface AuthServiceDeps {
  readonly prisma: PrismaClient;
  readonly hasher: PasswordHasher;
  readonly sessions: SessionService;
  readonly throttle: LoginThrottleService;
  readonly audit: AuditService;
  readonly clock: Clock;
}

/**
 * Login, logout and password change (IAM 02, IAM 04, IAM 06).
 *
 * Every failed login returns the same INVALID_CREDENTIALS response and takes
 * comparable time whether or not the account exists. The precise reason is
 * kept only in the audit trail.
 */
export class AuthService {
  constructor(private readonly deps: AuthServiceDeps) {}

  async login(
    input: LoginRequest,
    meta: RequestMeta,
    existingToken: string | undefined,
  ): Promise<SignedInSession> {
    const { prisma, hasher, throttle, audit, sessions, clock } = this.deps;
    const username = normalizeUsername(input.username);
    const throttleKeys = throttle.keysFor(username, meta.ipAddress);

    const lockedUntil = await throttle.lockedUntil(throttleKeys);
    if (lockedUntil) {
      await audit.record({
        action: 'auth.login.blocked',
        entityType: 'user',
        actor: null,
        request: meta,
        metadata: { username },
      });
      throw errors.rateLimited((lockedUntil.getTime() - clock.now().getTime()) / 1000);
    }

    const user = await prisma.user.findUnique({
      where: { usernameNormalized: username },
      include: { department: { select: { archivedAt: true } } },
    });
    const passwordMatches = user
      ? await hasher.verify(user.passwordHash, input.password)
      : await hasher.verifyAgainstDummy(input.password);

    const failure: LoginFailureReason | undefined = !user
      ? 'unknown_user'
      : !passwordMatches
        ? 'wrong_password'
        : user.status !== 'ACTIVE'
          ? 'account_disabled'
          : user.department.archivedAt !== null
            ? 'department_archived'
            : undefined;

    if (!user || failure) {
      await throttle.recordFailure(throttleKeys);
      await audit.record({
        action: 'auth.login.failed',
        entityType: 'user',
        entityId: user?.id ?? null,
        actor: null,
        request: meta,
        metadata: { username, reason: failure ?? 'unknown_user' },
      });
      throw errors.invalidCredentials();
    }

    await throttle.reset(throttle.accountKey(username));
    const upgradedHash = hasher.needsRehash(user.passwordHash)
      ? await hasher.hash(input.password)
      : undefined;

    const created = await prisma.$transaction(async (tx) => {
      if (existingToken !== undefined) {
        await sessions.revokeByToken(tx, existingToken, 'replaced');
      }
      await tx.user.update({
        where: { id: user.id },
        data: {
          lastLoginAt: clock.now(),
          ...(upgradedHash !== undefined ? { passwordHash: upgradedHash } : {}),
        },
      });
      const session = await sessions.create(tx, user.id, meta);
      await audit.record(
        {
          action: 'auth.login.succeeded',
          entityType: 'user',
          entityId: user.id,
          actor: { id: user.id, username: user.username },
          request: meta,
          metadata: { sessionId: session.sessionId, passwordRehashed: upgradedHash !== undefined },
        },
        tx,
      );
      return session;
    });

    return { token: created.token, auth: await this.resolve(created.token) };
  }

  async logout(auth: AuthContext, meta: RequestMeta): Promise<void> {
    const { prisma, sessions, audit } = this.deps;
    await prisma.$transaction(async (tx) => {
      await sessions.revoke(tx, auth.sessionId, 'logout');
      await audit.record(
        {
          action: 'auth.logout',
          entityType: 'user',
          entityId: auth.user.id,
          actor: { id: auth.user.id, username: auth.user.username },
          request: meta,
          metadata: { sessionId: auth.sessionId },
        },
        tx,
      );
    });
  }

  /**
   * Replaces the password, ends every session of the user (including other
   * devices) and starts a fresh session for the current browser.
   */
  async changePassword(
    auth: AuthContext,
    input: ChangePasswordRequest,
    meta: RequestMeta,
  ): Promise<SignedInSession> {
    const { prisma, hasher, throttle, sessions, audit, clock } = this.deps;
    const actor = { id: auth.user.id, username: auth.user.username };
    const user = await prisma.user.findUniqueOrThrow({ where: { id: auth.user.id } });
    const throttleKey = throttle.accountKey(user.usernameNormalized);

    const lockedUntil = await throttle.lockedUntil([throttleKey]);
    if (lockedUntil) {
      throw errors.rateLimited((lockedUntil.getTime() - clock.now().getTime()) / 1000);
    }

    if (!(await hasher.verify(user.passwordHash, input.currentPassword))) {
      await throttle.recordFailure([throttleKey]);
      await audit.record({
        action: 'auth.password.change_failed',
        entityType: 'user',
        entityId: user.id,
        actor,
        request: meta,
        metadata: { reason: 'wrong_current_password' },
      });
      throw errors.validation({ currentPassword: 'The current password is incorrect' });
    }

    const violations = checkPasswordPolicy(input.newPassword, {
      username: user.usernameNormalized,
      displayName: user.displayName,
    });
    if (input.newPassword === input.currentPassword) {
      violations.push('Choose a password different from the current one');
    }
    if (violations.length > 0) {
      throw errors.passwordPolicy({ newPassword: violations.join('. ') });
    }

    const passwordHash = await hasher.hash(input.newPassword);
    const now = clock.now();

    const created = await prisma.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: { id: user.id, version: user.version },
        data: {
          passwordHash,
          mustChangePassword: false,
          passwordChangedAt: now,
          version: { increment: 1 },
        },
      });
      if (updated.count !== 1) throw errors.versionConflict();

      const revokedSessions = await sessions.revokeAllForUser(tx, user.id, 'password_changed');
      const session = await sessions.create(tx, user.id, meta);
      await audit.record(
        {
          action: 'auth.password.changed',
          entityType: 'user',
          entityId: user.id,
          actor,
          request: meta,
          changes: diffFields(
            {
              mustChangePassword: user.mustChangePassword,
              passwordChangedAt: user.passwordChangedAt,
            },
            { mustChangePassword: false, passwordChangedAt: now },
            ['mustChangePassword', 'passwordChangedAt'],
          ),
          metadata: { revokedSessions },
        },
        tx,
      );
      return session;
    });

    await throttle.reset(throttleKey);
    return { token: created.token, auth: await this.resolve(created.token) };
  }

  private async resolve(token: string): Promise<AuthContext> {
    const result = await this.deps.sessions.validate(token);
    if (result.status !== 'valid') {
      // A session created a moment ago must validate; anything else is a server fault.
      throw errors.internal(new Error('Newly created session failed validation'));
    }
    return result.auth;
  }
}
