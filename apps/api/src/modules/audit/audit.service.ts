import type { AuditAction } from '@lcs/contracts';

import type { RequestMeta } from '../../http/auth-context.js';
import type { DbClient, PrismaClient } from '../../lib/prisma.js';
import type { FieldChanges, JsonValue } from './diff.js';

export interface AuditActor {
  readonly id: string;
  readonly username: string;
}

export interface AuditEntry {
  /** One of the catalogue, so the audit log can offer it as a filter. */
  readonly action: AuditAction;
  readonly entityType: string;
  readonly entityId?: string | null;
  /** Null for system or anonymous actions. */
  readonly actor: AuditActor | null;
  readonly request?: RequestMeta;
  readonly changes?: FieldChanges;
  readonly metadata?: Readonly<Record<string, JsonValue>>;
}

/**
 * Append-only business audit trail (AUD 01, AUD 03). Pass the transaction
 * client when the audited change is transactional, so the change and its
 * audit event commit or roll back together.
 */
export class AuditService {
  constructor(private readonly prisma: PrismaClient) {}

  async record(entry: AuditEntry, tx?: DbClient): Promise<void> {
    const client = tx ?? this.prisma;
    await client.auditEvent.create({
      data: {
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        actorUserId: entry.actor?.id ?? null,
        actorUsername: entry.actor?.username ?? null,
        requestId: entry.request?.requestId ?? null,
        ipAddress: entry.request?.ipAddress ?? null,
        userAgent: entry.request?.userAgent ?? null,
        ...(entry.changes ? { changes: entry.changes } : {}),
        ...(entry.metadata ? { metadata: entry.metadata } : {}),
      },
    });
  }
}
