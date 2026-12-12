import { MAX_WAYBILL_SEQUENCE } from '@lcs/contracts';

import { errors } from '../../lib/errors.js';
import type { DbClient } from '../../lib/prisma.js';

/**
 * Allocates the next waybill sequence (spec WB 01; ADR 0008). The single
 * counter row is locked by the upsert until the transaction ends, so
 * concurrent waybills receive consecutive numbers, and a rolled-back waybill
 * releases its number: numbers are never skipped or reused.
 */
export async function allocateWaybillSequence(tx: DbClient): Promise<number> {
  const current = await tx.$queryRaw<{ last_sequence: number }[]>`
    SELECT "last_sequence" FROM "waybill_counters" WHERE "singleton" FOR UPDATE`;
  if ((current[0]?.last_sequence ?? 0) >= MAX_WAYBILL_SEQUENCE) {
    throw errors.conflict(`All ${String(MAX_WAYBILL_SEQUENCE)} waybill numbers are used`);
  }
  const rows = await tx.$queryRaw<{ last_sequence: number }[]>`
    INSERT INTO "waybill_counters" ("singleton", "last_sequence", "updated_at")
    VALUES (true, 1, now())
    ON CONFLICT ("singleton") DO UPDATE
      SET "last_sequence" = "waybill_counters"."last_sequence" + 1, "updated_at" = now()
    RETURNING "last_sequence"`;
  const allocated = rows[0]?.last_sequence;
  if (allocated === undefined) throw new Error('Waybill number allocation returned no row');
  return allocated;
}
