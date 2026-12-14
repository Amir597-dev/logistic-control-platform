import { CURRENCY_LABELS, type Currency, type RateSnapshot } from '@lcs/contracts';

import { errors } from '../../lib/errors.js';
import { type DbClient, Prisma } from '../../lib/prisma.js';
import type { ExchangeRateService } from '../master-data/index.js';

export interface AppliedRate {
  readonly exchangeRateId: string | null;
  readonly unitsPerUsd: Prisma.Decimal;
  readonly snapshot: RateSnapshot;
}

const USD_RATE: AppliedRate = {
  exchangeRateId: null,
  unitsPerUsd: new Prisma.Decimal(1),
  snapshot: {
    exchangeRateId: null,
    unitsPerUsd: '1.00000000',
    effectiveDate: null,
    recordedBy: null,
  },
};

/**
 * The rate an amount is converted with (FIN 03; ADR 0005): ETB and DJF use
 * the rate in force on the date (units per 1 USD), USD uses 1. Null when no
 * rate of the currency had been recorded by then.
 */
export async function rateFor(
  tx: DbClient,
  exchangeRates: ExchangeRateService,
  currency: Currency,
  date: string,
): Promise<AppliedRate | null> {
  if (currency === 'USD') return USD_RATE;
  const rate = await exchangeRates.rateOn(tx, currency, date);
  if (!rate) return null;
  return {
    exchangeRateId: rate.id,
    unitsPerUsd: new Prisma.Decimal(rate.unitsPerUsd),
    snapshot: {
      exchangeRateId: rate.id,
      unitsPerUsd: rate.unitsPerUsd,
      effectiveDate: rate.effectiveDate,
      recordedBy: rate.recordedBy.displayName,
    },
  };
}

/** As {@link rateFor}, but a missing rate is a validation error on `field`. */
export async function requireRate(
  tx: DbClient,
  exchangeRates: ExchangeRateService,
  currency: Currency,
  date: string,
  field: string,
): Promise<AppliedRate> {
  const rate = await rateFor(tx, exchangeRates, currency, date);
  if (!rate) {
    throw errors.validation({
      [field]: `No ${CURRENCY_LABELS[currency]} rate is in force on this date. Record one under Exchange rates`,
    });
  }
  return rate;
}
