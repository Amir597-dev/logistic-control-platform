import type { Clock } from '../../lib/clock.js';
import { businessToday } from '../../lib/dates.js';
import { errors } from '../../lib/errors.js';
import type { DbClient } from '../../lib/prisma.js';

/**
 * Customer and employee balances are never stored on the master record: they
 * are calculated from posted ledger transactions (spec FIN 07; client
 * decision 2026-12-03). The ledger arrives in Phase 7; until then every
 * balance is zero. Phase 7 replaces {@link ZERO_BALANCES} in the composition
 * root without touching the master-data services.
 */
export interface BalanceReader {
  /** USD balances as NUMERIC(19,4) strings, keyed by customer id. */
  customerBalances(customerIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
  /** USD balances as NUMERIC(19,4) strings, keyed by employee id. */
  employeeBalances(employeeIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
}

export const ZERO_BALANCE = '0.0000';

export const ZERO_BALANCES: BalanceReader = {
  customerBalances: () => Promise.resolve(new Map()),
  employeeBalances: () => Promise.resolve(new Map()),
};

/**
 * Whether a customer or agent has orders that are not Completed. Orders
 * belong to the orders module, which implements this port, so master data
 * never reads its tables (ADR 0006: neither may be archived while it has
 * open orders). Called inside the archive transaction after the row lock.
 */
export interface OpenOrderReader {
  hasOpenOrders(
    tx: DbClient,
    party: { readonly customerId: string } | { readonly agentId: string },
  ): Promise<boolean>;
}

export function pageWindow(query: { readonly page: number; readonly pageSize: number }) {
  return { skip: (query.page - 1) * query.pageSize, take: query.pageSize };
}

/**
 * Orders by the requested column, then by record code so pages are stable.
 * `sort` comes from a contract enum of the model's own column names.
 */
export function sortThenCode<T>(query: {
  readonly sort: string;
  readonly order: 'asc' | 'desc';
}): T[] {
  if (query.sort === 'code') return [{ code: query.order } as T];
  return [{ [query.sort]: query.order } as T, { code: 'asc' } as T];
}

/** Rejects a business date after today in Africa/Addis_Ababa. */
export function assertNotInFuture(
  clock: Clock,
  value: string | undefined,
  field: string,
  message: string,
): void {
  if (value !== undefined && value > businessToday(clock)) {
    throw errors.validation({ [field]: message });
  }
}

export function isoOrNull(value: Date | null): string | null {
  return value?.toISOString() ?? null;
}
