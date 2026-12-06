import type { AuditEvent, AuditEventListQuery, Page } from '@lcs/contracts';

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
 * record type or record id.
 */
export class AuditQueryService {
  constructor(private readonly prisma: PrismaClient) {}

  async search(query: AuditEventListQuery): Promise<Page<AuditEvent>> {
    const occurredAt: Prisma.DateTimeFilter = {};
    if (query.from) occurredAt.gte = businessDayStart(query.from);
    if (query.to) occurredAt.lt = businessDayStart(query.to);

    const where: Prisma.AuditEventWhereInput = {
      ...(query.search
        ? {
            OR: [
              { actorUsername: containsText(query.search) },
              { action: containsText(query.search) },
              { entityType: containsText(query.search) },
              { entityId: containsText(query.search) },
            ],
          }
        : {}),
      ...(query.actor ? { actorUsername: { equals: query.actor, mode: 'insensitive' } } : {}),
      // A prefix such as `user.` finds every user action.
      ...(query.action ? { action: { startsWith: query.action } } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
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
}
