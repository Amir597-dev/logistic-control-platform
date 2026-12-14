import { Prisma } from '../../lib/prisma.js';

/**
 * SQL fragments shared by the report queries (ADR 0010). Every report reads
 * committed rows only; money is NUMERIC and is summed in PostgreSQL or with
 * Prisma.Decimal, never with floating point (spec FIN 04).
 */

/** NUMERIC as PostgreSQL returns it, normalised to database precision ("1250.5000"). */
export function money(value: Prisma.Decimal | string | number | null | undefined): string {
  return new Prisma.Decimal(value ?? 0).toFixed(4);
}

/** A decimal without trailing fraction zeros ("2.0000" → "2", "12.5000" → "12.5"). */
export function plainDecimal(value: Prisma.Decimal | string | number | null | undefined): string {
  return new Prisma.Decimal(value ?? 0).toFixed();
}

/** `AND <column> >= from AND <column> < to` for a DATE column; nothing for an open end. */
export function dateRangeSql(
  column: Prisma.Sql,
  range: { readonly from?: string | undefined; readonly to?: string | undefined },
): Prisma.Sql {
  return Prisma.sql`${range.from ? Prisma.sql`AND ${column} >= ${range.from}::date` : Prisma.empty}
    ${range.to ? Prisma.sql`AND ${column} < ${range.to}::date` : Prisma.empty}`;
}

/** `AND <column> >= start AND < end` for a TIMESTAMPTZ column and business-day bounds. */
export function instantRangeSql(
  column: Prisma.Sql,
  range: { readonly from?: Date | undefined; readonly to?: Date | undefined },
): Prisma.Sql {
  return Prisma.sql`${range.from ? Prisma.sql`AND ${column} >= ${range.from}` : Prisma.empty}
    ${range.to ? Prisma.sql`AND ${column} < ${range.to}` : Prisma.empty}`;
}

/**
 * Case-insensitive "contains" with `%`, `_` and `\` matched literally (the
 * same escaping as `containsText` for Prisma filters).
 */
export function containsSql(column: Prisma.Sql, search: string | undefined): Prisma.Sql {
  if (!search) return Prisma.empty;
  const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
  return Prisma.sql`AND ${column} ILIKE ${pattern}`;
}

/** Optional equality filter. */
export function equalsSql(column: Prisma.Sql, value: string | undefined, cast = ''): Prisma.Sql {
  if (value === undefined) return Prisma.empty;
  return cast === 'uuid'
    ? Prisma.sql`AND ${column} = ${value}::uuid`
    : Prisma.sql`AND ${column} = ${value}`;
}

/**
 * The kind an entry counts as: its own, or for a reversal the kind of the
 * entry it reverses (alias `orig`), so reversals net out where the original
 * was counted (ADR 0009 consequence, ADR 0010).
 */
export const EFFECTIVE_KIND = Prisma.sql`COALESCE(orig."kind", lt."kind")`;

/** Balance effect in USD: credits add, debits subtract (alias `lt`). */
export const SIGNED_USD = Prisma.sql`CASE lt."direction" WHEN 'CREDIT' THEN lt."amount_usd" ELSE -lt."amount_usd" END`;

/** Amount charged (debit positive, credit negative): how expenses are added up (alias `lt`). */
export const CHARGED_USD = Prisma.sql`CASE lt."direction" WHEN 'DEBIT' THEN lt."amount_usd" ELSE -lt."amount_usd" END`;

/** Effective kinds of an order's expenses: order charges, operations and order-related expenses. */
export const ORDER_EXPENSE_KINDS = Prisma.sql`('ORDER_CHARGE', 'OPERATION_EXPENSE', 'OPERATION_ADJUSTMENT', 'EXPENSE')`;

/** Report group of an entry in SQL, the same rule as `transactionGroupOf` in the contracts. */
export const GROUP_SQL = Prisma.sql`CASE ${EFFECTIVE_KIND}
    WHEN 'DEPOSIT' THEN 'DEPOSITS'
    WHEN 'INVOICE_PAYMENT' THEN 'INVOICE_PAYMENTS'
    WHEN 'EXPENSE' THEN CASE WHEN lt."expense_scope" = 'ORDER' THEN 'ORDER_RELATED' ELSE 'OTHER_EXPENSES' END
    ELSE 'ORDER_RELATED' END`;

/** Completed share in percent with one decimal ("22.6"), using integers only. */
export function percent(part: number, whole: number): string {
  if (whole <= 0) return '0.0';
  const tenths = Math.round((part * 1000) / whole);
  return `${String(Math.floor(tenths / 10))}.${String(tenths % 10)}`;
}
