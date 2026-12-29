import {
  AUDIT_ACTION_LABELS,
  AUDIT_RECORD_TYPE_LABELS,
  type AuditEvent,
  type AuditEventListQuery,
  type Page,
} from '@lcs/contracts';

import { businessDayStart } from '../../lib/dates.js';
import { containsText } from '../../lib/persistence.js';
import type { Prisma, PrismaClient } from '../../lib/prisma.js';

/**
 * Audit search (AUD 02). Read-only: events are written by AuditService and
 * protected against change by the database (append-only triggers).
 *
 * `from` is inclusive and `to` exclusive, both whole days in the business
 * time zone, so `from=2026-12-01&to=2026-12-02` is exactly 1 December in Addis Ababa.
 * `search` finds its text (literally, ignoring case) in the username, action,
 * record type or record id, or in the names shown for the action and record type.
 */
export class AuditQueryService {
  constructor(private readonly prisma: PrismaClient) {}

  async search(query: AuditEventListQuery): Promise<Page<AuditEvent>> {
    const occurredAt: Prisma.DateTimeFilter = {};
    if (query.from) occurredAt.gte = businessDayStart(query.from);
    if (query.to) occurredAt.lt = businessDayStart(query.to);

    // Usernames never change and users are never deleted: match on the indexed user id.
    const actors =
      query.actor.length > 0
        ? await this.prisma.user.findMany({
            where: { usernameNormalized: { in: query.actor } },
            select: { id: true },
          })
        : null;

    const where: Prisma.AuditEventWhereInput = {
      ...(query.search
        ? {
            OR: [
              { actorUsername: containsText(query.search) },
              { action: containsText(query.search) },
              { entityType: containsText(query.search) },
              { entityId: containsText(query.search) },
              // The log shows names, so "Order created" finds `order.created`.
              { action: { in: codesNamed(AUDIT_ACTION_LABELS, query.search) } },
              { entityType: { in: codesNamed(AUDIT_RECORD_TYPE_LABELS, query.search) } },
            ],
          }
        : {}),
      ...(actors ? { actorUserId: { in: actors.map((user) => user.id) } } : {}),
      // A prefix such as `user.` finds every user action.
      ...(query.action.length > 0
        ? { AND: { OR: query.action.map((action) => ({ action: { startsWith: action } })) } }
        : {}),
      ...(query.entityType.length > 0 ? { entityType: { in: query.entityType } } : {}),
      ...(query.entityId ? { entityId: query.entityId } : {}),
      ...(query.from || query.to ? { occurredAt } : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.auditEvent.findMany({
        where,
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.auditEvent.count({ where }),
    ]);

    return {
      items: rows.map((row) => ({
        id: row.id,
        occurredAt: row.occurredAt.toISOString(),
        action: row.action,
        entityType: row.entityType,
        entityId: row.entityId,
        actor: { id: row.actorUserId, username: row.actorUsername },
        requestId: row.requestId,
        ipAddress: row.ipAddress,
        changes: (row.changes ?? null) as AuditEvent['changes'],
        metadata: (row.metadata ?? null) as AuditEvent['metadata'],
      })),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  /** The usernames that appear in the audit log, for its filter. */
  async usernames(): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ username: string }[]>`
      SELECT u."username"
      FROM "users" u
      WHERE EXISTS (SELECT 1 FROM "audit_events" e WHERE e."actor_user_id" = u."id")
      ORDER BY u."username_normalized"`;
    return rows.map((row) => row.username);
  }
}

/** The codes whose name contains the text, ignoring case. */
function codesNamed(labels: Readonly<Record<string, string>>, text: string): string[] {
  const needle = text.toLowerCase();
  return Object.entries(labels)
    .filter(([, label]) => label.toLowerCase().includes(needle))
    .map(([code]) => code);
}
