import type { ModuleId } from '@lcs/contracts';

import type { Config } from '../../config/env.js';
import type { AuthContext, RequestMeta } from '../../http/auth-context.js';
import type { Clock } from '../../lib/clock.js';
import { hmacSha256, randomToken } from '../../lib/crypto.js';
import type { DbClient, PrismaClient } from '../../lib/prisma.js';
import { effectivePermissions } from './permissions.js';

/** Activity updates are written at most once per interval to limit database writes. */
const TOUCH_INTERVAL_MS = 60_000;

export type SessionRevocationReason =
  | 'logout'
  | 'replaced'
  | 'password_changed'
  | 'password_reset'
  | 'expired'
  | 'user_disabled'
  | 'forced_sign_out';

export type SessionValidation =
  | { readonly status: 'valid'; readonly auth: AuthContext }
  | { readonly status: 'invalid' };

/**
 * Server-side sessions (spec sections 4.2 and 4.3).
 *
 * The cookie carries a 256-bit random token. Only HMAC(SESSION_SECRET, token)
 * is stored, so neither a database copy nor a backup contains usable tokens.
 * A session ends at the idle limit (8 hours by default) or the absolute limit
 * (24 hours by default), whichever comes first, or when it is revoked.
 */
export class SessionService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly config: Config['session'],
    private readonly enabledModules: readonly ModuleId[],
    private readonly clock: Clock,
  ) {}

  async create(
    tx: DbClient,
    userId: string,
    meta: RequestMeta,
  ): Promise<{ token: string; sessionId: string; absoluteExpiresAt: Date }> {
    const now = this.clock.now();
    const token = randomToken(32);
    const absoluteExpiresAt = new Date(now.getTime() + this.config.absoluteTimeoutMs);
    const idleExpiresAt = new Date(
      Math.min(now.getTime() + this.config.idleTimeoutMs, absoluteExpiresAt.getTime()),
    );
    const session = await tx.session.create({
      data: {
        tokenHash: this.hashToken(token),
        userId,
        createdAt: now,
        lastSeenAt: now,
        idleExpiresAt,
        absoluteExpiresAt,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
      },
      select: { id: true },
    });
    return { token, sessionId: session.id, absoluteExpiresAt };
  }

  /** Resolves a cookie token into an authenticated context, extending the idle limit. */
  async validate(token: string): Promise<SessionValidation> {
    const now = this.clock.now();
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: this.hashToken(token) },
      include: {
        user: {
          include: {
            department: { include: { permissions: { select: { permissionCode: true } } } },
          },
        },
      },
    });

    if (
      !session ||
      session.revokedAt !== null ||
      now >= session.idleExpiresAt ||
      now >= session.absoluteExpiresAt ||
      session.user.status !== 'ACTIVE' ||
      session.user.department.archivedAt !== null
    ) {
      return { status: 'invalid' };
    }

    let idleExpiresAt = session.idleExpiresAt;
    if (now.getTime() - session.lastSeenAt.getTime() >= TOUCH_INTERVAL_MS) {
      idleExpiresAt = new Date(
        Math.min(now.getTime() + this.config.idleTimeoutMs, session.absoluteExpiresAt.getTime()),
      );
      await this.prisma.session.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { lastSeenAt: now, idleExpiresAt },
      });
    }

    const { user } = session;
    return {
      status: 'valid',
      auth: {
        sessionId: session.id,
        user: {
          id: user.id,
          username: user.username,
          displayName: user.displayName,
          mustChangePassword: user.mustChangePassword,
          department: {
            id: user.department.id,
            code: user.department.code,
            name: user.department.name,
          },
        },
        permissions: effectivePermissions(
          user.department.permissions.map((grant) => grant.permissionCode),
          this.enabledModules,
        ),
        session: { idleExpiresAt, absoluteExpiresAt: session.absoluteExpiresAt },
      },
    };
  }

  async revoke(tx: DbClient, sessionId: string, reason: SessionRevocationReason): Promise<void> {
    await tx.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: this.clock.now(), revokedReason: reason },
    });
  }

  async revokeByToken(tx: DbClient, token: string, reason: SessionRevocationReason): Promise<void> {
    await tx.session.updateMany({
      where: { tokenHash: this.hashToken(token), revokedAt: null },
      data: { revokedAt: this.clock.now(), revokedReason: reason },
    });
  }

  async revokeAllForUser(
    tx: DbClient,
    userId: string,
    reason: SessionRevocationReason,
  ): Promise<number> {
    const result = await tx.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: this.clock.now(), revokedReason: reason },
    });
    return result.count;
  }

  /** Housekeeping: deletes sessions that ended more than `retentionMs` ago. */
  async purgeEnded(retentionMs: number): Promise<number> {
    const cutoff = new Date(this.clock.now().getTime() - retentionMs);
    const result = await this.prisma.session.deleteMany({
      where: {
        OR: [
          { absoluteExpiresAt: { lt: cutoff } },
          { idleExpiresAt: { lt: cutoff } },
          { revokedAt: { lt: cutoff } },
        ],
      },
    });
    return result.count;
  }

  private hashToken(token: string): string {
    return hmacSha256(this.config.secret, token);
  }
}
