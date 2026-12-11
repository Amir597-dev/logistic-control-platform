import { createHash } from 'node:crypto';

import { HEADERS, IDEMPOTENCY_KEY_PATTERN } from '@lcs/contracts';
import type { Request } from 'express';

import type { Clock } from '../lib/clock.js';
import { errors } from '../lib/errors.js';
import type { DbClient, PrismaClient } from '../lib/prisma.js';

/** Who sends a key for which business action, e.g. `operations.create`. */
export interface IdempotencyScope {
  readonly userId: string;
  readonly scope: string;
  readonly key: string;
}

/** Keys are kept this long; a retry after that is treated as a new request. */
export const IDEMPOTENCY_RETENTION_MS = 24 * 60 * 60 * 1000;

const KEY_REUSED =
  'This Idempotency-Key was already used for a different request. Use a new key for a new request';

/**
 * Duplicate-submission protection (spec section 7.5). A request carrying an
 * `Idempotency-Key` header stores a fingerprint of its content and the
 * resource it created, in the transaction that creates it. A repeat with the
 * same key and content returns that resource; the same key with different
 * content is refused with 409.
 */
export class IdempotencyStore {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly clock: Clock,
  ) {}

  /**
   * The resource created earlier under this key, when the content matches;
   * undefined when the key is new. Throws CONFLICT when the content differs.
   */
  async replay(scope: IdempotencyScope, requestHash: string): Promise<string | undefined> {
    const row = await this.prisma.idempotencyKey.findUnique({
      where: { userId_scope_key: { userId: scope.userId, scope: scope.scope, key: scope.key } },
    });
    if (!row) return undefined;
    if (row.requestHash !== requestHash) throw errors.conflict(KEY_REUSED);
    return row.resourceId;
  }

  /** Records the key with the created resource; a concurrent duplicate fails with a unique violation. */
  async record(
    tx: DbClient,
    scope: IdempotencyScope,
    requestHash: string,
    resourceId: string,
  ): Promise<void> {
    await tx.idempotencyKey.create({
      data: {
        userId: scope.userId,
        scope: scope.scope,
        key: scope.key,
        requestHash,
        resourceId,
      },
    });
  }

  /** Housekeeping: removes keys older than the retention period. */
  async purgeExpired(): Promise<number> {
    const cutoff = new Date(this.clock.now().getTime() - IDEMPOTENCY_RETENTION_MS);
    const { count } = await this.prisma.idempotencyKey.deleteMany({
      where: { createdAt: { lt: cutoff } },
    });
    return count;
  }
}

/** The request's Idempotency-Key, validated; undefined when the header is absent. */
export function readIdempotencyKey(req: Request): string | undefined {
  const value = req.get(HEADERS.idempotencyKey);
  if (value === undefined) return undefined;
  if (!IDEMPOTENCY_KEY_PATTERN.test(value)) {
    throw errors.validation({
      [HEADERS.idempotencyKey]: 'Use 8 to 200 letters, digits, dashes, dots, colons or underscores',
    });
  }
  return value;
}

/** SHA-256 of a canonical JSON form of the request content (object keys sorted). */
export function requestFingerprint(content: unknown): string {
  return createHash('sha256').update(canonicalJson(content)).digest('hex');
}

function canonicalJson(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
}
