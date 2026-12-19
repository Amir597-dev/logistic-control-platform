import { errors } from './errors.js';
import { type DbClient, Prisma } from './prisma.js';

/**
 * Small persistence helpers shared by the domain services. They encode the
 * rules in docs/database.md: optimistic concurrency through `version`, and
 * unique constraints that answer with a field-level CONFLICT.
 */

/**
 * After an `updateMany({ where: { id, version } })`, distinguishes a stale
 * version (409 VERSION_CONFLICT) from a record that does not exist (404).
 */
export async function assertVersionedUpdate(
  updatedCount: number,
  exists: () => Promise<boolean>,
): Promise<void> {
  if (updatedCount === 1) return;
  if (await exists()) throw errors.versionConflict();
  throw errors.notFound();
}

/** Compares the version the client read with the stored one before a multi-step change. */
export function assertVersion(stored: number, expected: number): void {
  if (stored !== expected) throw errors.versionConflict();
}

/**
 * Runs an `update({ where: { id, version } })` on a record the transaction
 * has already read. If it no longer matches, a concurrent request changed it
 * in between (P2025), which is a version conflict, not a missing record.
 */
export async function updateVersioned<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
      throw errors.versionConflict();
    }
    throw error;
  }
}

export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/**
 * Runs `operation`; a unique-constraint violation (a concurrent request won
 * the race past the service's own duplicate check) becomes the same
 * field-level conflict the check would have produced.
 */
export async function mapUniqueViolation<T>(
  operation: () => Promise<T>,
  message: string,
  fields: Readonly<Record<string, string>>,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (isUniqueViolation(error)) throw errors.conflict(message, fields);
    throw error;
  }
}

/** Tables whose rows services lock explicitly (fixed list: the name is spliced into SQL). */
const LOCKABLE_TABLES = [
  'customers',
  'agents',
  'employees',
  'expense_types',
  'orders',
  'operations',
  'waybills',
] as const;
/** Lockable tables without an `archived_at` column. */
const NOT_ARCHIVABLE: readonly LockableTable[] = ['orders', 'operations', 'waybills'];
export type LockableTable = (typeof LOCKABLE_TABLES)[number];

/**
 * Locks one row until the transaction ends and reports whether it exists.
 * `update` (FOR UPDATE) serialises changes to the record; `share` (FOR SHARE)
 * keeps it from changing while the transaction relies on it, for example an
 * order relying on its customer staying active. Archiving a customer locks
 * its row first, so a new order for it either commits before the archive
 * checks for open orders or sees the customer archived.
 */
export async function lockRow(
  tx: DbClient,
  table: LockableTable,
  id: string,
  mode: 'update' | 'share',
): Promise<{ readonly archivedAt: Date | null } | undefined> {
  if (!LOCKABLE_TABLES.includes(table)) throw new Error(`Table ${table} cannot be locked`);
  const tableSql = Prisma.raw(`"${table}"`);
  const archivedSql = Prisma.raw(
    NOT_ARCHIVABLE.includes(table) ? 'NULL::timestamptz' : '"archived_at"',
  );
  const lockSql = Prisma.raw(mode === 'update' ? 'FOR UPDATE' : 'FOR SHARE');
  const rows = await tx.$queryRaw<{ archived_at: Date | null }[]>`
    SELECT ${archivedSql} AS "archived_at" FROM ${tableSql} WHERE "id" = ${id}::uuid ${lockSql}`;
  const row = rows[0];
  return row ? { archivedAt: row.archived_at } : undefined;
}

/**
 * Money in the API's 4-decimal string format, e.g. "1250.5000". Stored money
 * is NUMERIC(19,2), whole cents (ADR 0013), so the last two digits are 0.
 */
export function moneyToString(value: Prisma.Decimal): string {
  return value.toFixed(4);
}

/** NUMERIC(19,8) exchange rate at database precision, e.g. "155.25000000". */
export function rateToString(value: Prisma.Decimal): string {
  return value.toFixed(8);
}

/**
 * Case-insensitive substring filter for list search. Prisma passes `contains`
 * to PostgreSQL ILIKE unescaped, so `%`, `_` and `\` typed by a user would act
 * as wildcards (a search for "%" would match every row); they are escaped
 * with PostgreSQL's default LIKE escape character, the backslash.
 */
export function containsText(search: string) {
  return { contains: search.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const };
}

/** `where` fragment for the `active` / `archived` / `all` list filter of archivable records. */
export function archiveStatusWhere(status: 'active' | 'archived' | 'all'): {
  archivedAt?: null | { not: null };
} {
  if (status === 'active') return { archivedAt: null };
  if (status === 'archived') return { archivedAt: { not: null } };
  return {};
}

/** Tables whose active names are unique ignoring case and spacing (see the master-data migration). */
const NORMALIZED_NAME_COLUMNS = {
  customers: 'company_name',
  agents: 'name',
  expense_types: 'name',
} as const;

/**
 * Finds an active row whose name equals `name` ignoring case and runs of
 * whitespace. Uses the exact expression of the partial unique index, so the
 * check and the constraint can never disagree.
 */
export async function findActiveByNormalizedName(
  tx: DbClient,
  table: keyof typeof NORMALIZED_NAME_COLUMNS,
  name: string,
  exceptId: string | undefined,
): Promise<{ id: string; code: string } | undefined> {
  const tableSql = Prisma.raw(`"${table}"`);
  const columnSql = Prisma.raw(`"${NORMALIZED_NAME_COLUMNS[table]}"`);
  const rows = await tx.$queryRaw<{ id: string; code: string }[]>`
    SELECT "id"::text AS "id", "code"
    FROM ${tableSql}
    WHERE "archived_at" IS NULL
      AND lower(regexp_replace(${columnSql}, '\\s+', ' ', 'g'))
        = lower(regexp_replace(${name}, '\\s+', ' ', 'g'))
      AND (${exceptId ?? null}::uuid IS NULL OR "id" <> ${exceptId ?? null}::uuid)
    LIMIT 1`;
  return rows[0];
}
