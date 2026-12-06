import {
  type CreateExchangeRateRequest,
  type CurrentExchangeRates,
  type ExchangeRate,
  type ExchangeRateListQuery,
  type Page,
  RATE_CURRENCIES,
  type RateCurrency,
} from '@lcs/contracts';

import type { CommandContext } from '../../http/auth-context.js';
import type { Clock } from '../../lib/clock.js';
import { businessToday, dateOnlyFromDb, dateOnlyToDb } from '../../lib/dates.js';
import { rateToString } from '../../lib/persistence.js';
import type { DbClient, Prisma, PrismaClient } from '../../lib/prisma.js';
import type { AuditService } from '../audit/index.js';
import { assertNotInFuture, pageWindow } from './shared.js';

interface ExchangeRateServiceDeps {
  readonly prisma: PrismaClient;
  readonly audit: AuditService;
  readonly clock: Clock;
}

const RATE_INCLUDE = {
  recordedBy: { select: { id: true, displayName: true } },
} as const satisfies Prisma.ExchangeRateInclude;

type RateRow = Prisma.ExchangeRateGetPayload<{ include: typeof RATE_INCLUDE }>;

/** Latest effective date on or before the day, then the latest recorded (spec MDM 07). */
const IN_FORCE_ORDER: Prisma.ExchangeRateOrderByWithRelationInput[] = [
  { effectiveDate: 'desc' },
  { createdAt: 'desc' },
  { id: 'desc' },
];

/**
 * ETB and DJF rates against USD (client "Setup > Rate"; spec MDM 06, MDM 07).
 * A rate is stored exactly as entered, as units per 1 USD. History is
 * append-only, enforced by the database: a change or correction is recorded
 * as a new rate, and the rates of past transactions never move.
 */
export class ExchangeRateService {
  constructor(private readonly deps: ExchangeRateServiceDeps) {}

  async list(query: ExchangeRateListQuery): Promise<Page<ExchangeRate>> {
    const { prisma } = this.deps;
    const where: Prisma.ExchangeRateWhereInput = query.currency ? { currency: query.currency } : {};
    const [rows, total] = await Promise.all([
      prisma.exchangeRate.findMany({
        where,
        include: RATE_INCLUDE,
        orderBy: IN_FORCE_ORDER,
        ...pageWindow(query),
      }),
      prisma.exchangeRate.count({ where }),
    ]);
    return { items: rows.map(toExchangeRate), page: query.page, pageSize: query.pageSize, total };
  }

  /** The rates in force today in Africa/Addis_Ababa. */
  async current(): Promise<CurrentExchangeRates> {
    const asOf = businessToday(this.deps.clock);
    const [etb, djf] = await Promise.all(
      RATE_CURRENCIES.map((currency) => this.rateOn(this.deps.prisma, currency, asOf)),
    );
    return { asOf, rates: { ETB: etb ?? null, DJF: djf ?? null } };
  }

  /**
   * The rate in force on a business date, or null when none had been recorded
   * by then. Later phases call this when they convert an amount to USD and
   * store the rate used with the transaction.
   */
  async rateOn(tx: DbClient, currency: RateCurrency, date: string): Promise<ExchangeRate | null> {
    const row = await tx.exchangeRate.findFirst({
      where: { currency, effectiveDate: { lte: dateOnlyToDb(date) } },
      include: RATE_INCLUDE,
      orderBy: IN_FORCE_ORDER,
    });
    return row ? toExchangeRate(row) : null;
  }

  /** Rates can be recorded for today or back-dated, never for a future day. */
  async record(input: CreateExchangeRateRequest, context: CommandContext): Promise<ExchangeRate> {
    const { prisma, audit, clock } = this.deps;
    assertNotInFuture(
      clock,
      input.effectiveDate,
      'effectiveDate',
      'The effective date cannot be in the future',
    );
    const created = await prisma.$transaction(async (tx) => {
      const row = await tx.exchangeRate.create({
        data: {
          currency: input.currency,
          unitsPerUsd: input.unitsPerUsd,
          effectiveDate: dateOnlyToDb(input.effectiveDate),
          note: input.note ?? null,
          recordedByUserId: context.actor.id,
        },
        include: RATE_INCLUDE,
      });
      await audit.record(
        {
          action: 'exchange-rate.recorded',
          entityType: 'exchange-rate',
          entityId: row.id,
          actor: context.actor,
          request: context.request,
          metadata: {
            currency: row.currency,
            unitsPerUsd: rateToString(row.unitsPerUsd),
            effectiveDate: dateOnlyFromDb(row.effectiveDate),
          },
        },
        tx,
      );
      return row;
    });
    return toExchangeRate(created);
  }
}

function toExchangeRate(row: RateRow): ExchangeRate {
  return {
    id: row.id,
    // The database rejects USD rows (exchange_rates_currency_chk).
    currency: row.currency as RateCurrency,
    unitsPerUsd: rateToString(row.unitsPerUsd),
    effectiveDate: dateOnlyFromDb(row.effectiveDate),
    note: row.note,
    recordedBy: { ...row.recordedBy },
    createdAt: row.createdAt.toISOString(),
  };
}
