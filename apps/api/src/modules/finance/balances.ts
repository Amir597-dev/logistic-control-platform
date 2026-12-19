import type { LedgerAccountType } from '@lcs/contracts';

import type { DbClient } from '../../lib/prisma.js';
import { Prisma } from '../../lib/prisma.js';
import type { BalanceReader } from '../master-data/index.js';

/** The signed USD effect of a row in SQL: credits add, debits subtract. */
const SIGNED = Prisma.sql`CASE "direction" WHEN 'CREDIT' THEN "amount_usd" ELSE -"amount_usd" END`;

function accountColumn(accountType: LedgerAccountType) {
  return Prisma.raw(accountType === 'CUSTOMER' ? '"customer_id"' : '"employee_id"');
}

/** A sum of NUMERIC(19,2) amounts in the API's 4-decimal format ("535.6100"). */
function money(value: Prisma.Decimal | string | null | undefined): string {
  return new Prisma.Decimal(value ?? 0).toFixed(4);
}

/**
 * Balances are never stored (spec FIN 05; ADR 0009): each is the sum of the
 * account's posted entries, credits minus debits, in USD. Every entry is whole
 * cents (ADR 0013), so every balance is too. Indexed by
 * (customer_id, sequence) and (employee_id, sequence).
 */
export async function balancesOf(
  db: DbClient,
  accountType: LedgerAccountType,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const column = accountColumn(accountType);
  const rows = await db.$queryRaw<{ account_id: string; balance: Prisma.Decimal }[]>`
    SELECT ${column}::text AS "account_id", SUM(${SIGNED}) AS "balance"
    FROM "ledger_transactions"
    WHERE ${column} = ANY(${[...ids]}::uuid[])
    GROUP BY ${column}`;
  return new Map(rows.map((row) => [row.account_id, money(row.balance)]));
}

/** The account's balance from the entries posted before `sequence` (posting order). */
export async function balanceBefore(
  db: DbClient,
  accountType: LedgerAccountType,
  accountId: string,
  sequence: number,
): Promise<string> {
  const column = accountColumn(accountType);
  const rows = await db.$queryRaw<{ balance: Prisma.Decimal | null }[]>`
    SELECT SUM(${SIGNED}) AS "balance" FROM "ledger_transactions"
    WHERE ${column} = ${accountId}::uuid AND "sequence" < ${sequence}`;
  return money(rows[0]?.balance);
}

export async function balanceOf(
  db: DbClient,
  accountType: LedgerAccountType,
  accountId: string,
): Promise<string> {
  return (await balancesOf(db, accountType, [accountId])).get(accountId) ?? money(null);
}

/** Sum of every balance of one account type and the number of accounts with entries. */
export async function totalBalance(
  db: DbClient,
  accountType: LedgerAccountType,
): Promise<{ readonly totalUsd: string; readonly accounts: number }> {
  const column = accountColumn(accountType);
  const rows = await db.$queryRaw<{ total: Prisma.Decimal | null; accounts: bigint }[]>`
    SELECT SUM(${SIGNED}) AS "total", COUNT(DISTINCT ${column}) AS "accounts"
    FROM "ledger_transactions" WHERE ${column} IS NOT NULL`;
  return { totalUsd: money(rows[0]?.total), accounts: Number(rows[0]?.accounts ?? 0n) };
}

/** Customer and employee balances for the master-data screens (replaces ZERO_BALANCES). */
export class PrismaBalanceReader implements BalanceReader {
  constructor(private readonly db: DbClient) {}

  customerBalances(customerIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    return balancesOf(this.db, 'CUSTOMER', customerIds);
  }

  employeeBalances(employeeIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    return balancesOf(this.db, 'EMPLOYEE', employeeIds);
  }
}
