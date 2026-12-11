import { MAX_FILE_SEQUENCE } from '@lcs/contracts';

import { errors } from '../../lib/errors.js';
import type { DbClient } from '../../lib/prisma.js';

/**
 * Allocates the next File Number sequence of a customer (spec OPS 03; ADR
 * 0005, ADR 0007). The counter row is locked by the upsert until the
 * transaction ends, so concurrent operations of the customer receive
 * consecutive numbers, and a rolled-back operation releases its number:
 * numbers are never skipped or reused.
 */
export async function allocateFileSequence(tx: DbClient, customerId: string): Promise<number> {
  const current = await tx.$queryRaw<{ last_sequence: number }[]>`
    SELECT "last_sequence" FROM "operation_file_counters"
    WHERE "customer_id" = ${customerId}::uuid FOR UPDATE`;
  if ((current[0]?.last_sequence ?? 0) >= MAX_FILE_SEQUENCE) {
    throw errors.conflict(
      `This customer has used all ${String(MAX_FILE_SEQUENCE)} File Numbers of its initials`,
    );
  }
  const rows = await tx.$queryRaw<{ last_sequence: number }[]>`
    INSERT INTO "operation_file_counters" ("customer_id", "last_sequence", "updated_at")
    VALUES (${customerId}::uuid, 1, now())
    ON CONFLICT ("customer_id") DO UPDATE
      SET "last_sequence" = "operation_file_counters"."last_sequence" + 1, "updated_at" = now()
    RETURNING "last_sequence"`;
  const allocated = rows[0]?.last_sequence;
  if (allocated === undefined) throw new Error('File Number allocation returned no row');
  return allocated;
}
