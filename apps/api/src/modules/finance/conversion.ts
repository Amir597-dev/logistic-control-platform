import { Prisma } from '../../lib/prisma.js';

/**
 * High-precision decimal for the division, so the only rounding is the final
 * one to cents (no double rounding). The database checks the stored
 * amount with exact multiplication (ledger_transactions_amount_usd_chk).
 */
const Precise = Prisma.Decimal.clone({ precision: 60, rounding: Prisma.Decimal.ROUND_HALF_UP });

/** Money is stored in whole cents (ADR 0013). */
export const USD_DECIMALS = 2;

/**
 * Converts an amount to US dollars with a rate stated as units per 1 USD
 * (ADR 0005, ADR 0009, ADR 0013): amount ÷ rate, rounded half up to cents, with
 * decimal arithmetic only (spec FIN 04). A USD amount has rate 1.
 */
export function toUsd(
  amount: Prisma.Decimal | string,
  unitsPerUsd: Prisma.Decimal | string,
): Prisma.Decimal {
  const rate = new Precise(unitsPerUsd.toString());
  if (!rate.greaterThan(0)) throw new Error('An exchange rate must be positive');
  const usd = new Precise(amount.toString())
    .dividedBy(rate)
    .toDecimalPlaces(USD_DECIMALS, Precise.ROUND_HALF_UP);
  return new Prisma.Decimal(usd.toFixed(USD_DECIMALS));
}

/** The balance effect of an entry: +USD for a credit, −USD for a debit. */
export function signedUsd(
  direction: 'CREDIT' | 'DEBIT',
  amountUsd: Prisma.Decimal,
): Prisma.Decimal {
  return direction === 'CREDIT' ? amountUsd : amountUsd.negated();
}
