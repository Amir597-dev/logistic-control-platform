import { MAX_FINANCE_SEQUENCE } from '@lcs/contracts';

import { errors } from '../../lib/errors.js';
import type { DbClient } from '../../lib/prisma.js';

/** The number series of the finance module (ADR 0009). */
export type FinanceSeries = 'LEDGER' | 'INVOICE' | 'PAYMENT';

const SERIES_NOUNS: Readonly<Record<FinanceSeries, string>> = {
  LEDGER: 'ledger transaction',
  INVOICE: 'invoice',
  PAYMENT: 'payment',
};

/**
 * Allocates the next number of a series. The counter row is locked by the
 * upsert until the transaction ends, so concurrent postings receive
 * consecutive numbers and a rolled-back posting releases its number: numbers
 * are never skipped or reused (same scheme as waybill numbers).
 */
export async function allocateSequence(tx: DbClient, series: FinanceSeries): Promise<number> {
  const current = await tx.$queryRaw<{ last_sequence: number }[]>`
    SELECT "last_sequence" FROM "finance_counters" WHERE "series" = ${series} FOR UPDATE`;
  if ((current[0]?.last_sequence ?? 0) >= MAX_FINANCE_SEQUENCE) {
    throw errors.conflict(
      `All ${String(MAX_FINANCE_SEQUENCE)} ${SERIES_NOUNS[series]} numbers are used`,
    );
  }
  const rows = await tx.$queryRaw<{ last_sequence: number }[]>`
    INSERT INTO "finance_counters" ("series", "last_sequence", "updated_at")
    VALUES (${series}, 1, now())
    ON CONFLICT ("series") DO UPDATE
      SET "last_sequence" = "finance_counters"."last_sequence" + 1, "updated_at" = now()
    RETURNING "last_sequence"`;
  const allocated = rows[0]?.last_sequence;
  if (allocated === undefined) throw new Error('Finance number allocation returned no row');
  return allocated;
}
