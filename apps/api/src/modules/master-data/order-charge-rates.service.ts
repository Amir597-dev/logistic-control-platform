import {
  type CreateOrderChargeRateRequest,
  type CurrentOrderChargeRates,
  ORDER_CHARGE_KINDS,
  type OrderChargeKind,
  type OrderChargeRate,
  type OrderChargeRateListQuery,
  type Page,
} from '@lcs/contracts';

import type { CommandContext } from '../../http/auth-context.js';
import type { Clock } from '../../lib/clock.js';
import { businessToday, dateOnlyFromDb, dateOnlyToDb } from '../../lib/dates.js';
import { moneyToString } from '../../lib/persistence.js';
import type { DbClient, Prisma, PrismaClient } from '../../lib/prisma.js';
import type { AuditService } from '../audit/index.js';
import { pageWindow } from './shared.js';

interface OrderChargeRateServiceDeps {
  readonly prisma: PrismaClient;
  readonly audit: AuditService;
  readonly clock: Clock;
}

const RATE_INCLUDE = {
  recordedBy: { select: { id: true, displayName: true } },
} as const satisfies Prisma.OrderChargeRateInclude;

type RateRow = Prisma.OrderChargeRateGetPayload<{ include: typeof RATE_INCLUDE }>;

/** Latest effective date on or before the day, then the latest recorded. */
const IN_FORCE_ORDER: Prisma.OrderChargeRateOrderByWithRelationInput[] = [
  { effectiveDate: 'desc' },
  { createdAt: 'desc' },
  { id: 'desc' },
];

/**
 * USD rates of the automatic order charges (client decisions 2026-12-08):
 * File Cost per order and the Service Charge per container size or per ton
 * of bulk weight. History is append-only, enforced by the database. A change
 * is a new rate with its own effective date, which may be in the future, so a
 * price change can be scheduled. Orders use the rate in force on their order
 * date and store the amounts charged (Phase 4).
 */
export class OrderChargeRateService {
  constructor(private readonly deps: OrderChargeRateServiceDeps) {}

  async list(query: OrderChargeRateListQuery): Promise<Page<OrderChargeRate>> {
    const { prisma } = this.deps;
    const where: Prisma.OrderChargeRateWhereInput =
      query.kind.length > 0 ? { kind: { in: query.kind } } : {};
    const [rows, total] = await Promise.all([
      prisma.orderChargeRate.findMany({
        where,
        include: RATE_INCLUDE,
        orderBy: IN_FORCE_ORDER,
        ...pageWindow(query),
      }),
      prisma.orderChargeRate.count({ where }),
    ]);
    return { items: rows.map(toRate), page: query.page, pageSize: query.pageSize, total };
  }

  /** The rate of each charge in force today (Africa/Addis_Ababa) and its next scheduled change. */
  async current(): Promise<CurrentOrderChargeRates> {
    const { prisma, clock } = this.deps;
    const asOf = businessToday(clock);
    const rates = await Promise.all(
      ORDER_CHARGE_KINDS.map(async (kind) => {
        const [current, next] = await Promise.all([
          this.rateOn(prisma, kind, asOf),
          prisma.orderChargeRate.findFirst({
            where: { kind, effectiveDate: { gt: dateOnlyToDb(asOf) } },
            include: RATE_INCLUDE,
            // The earliest future date; of several rates for it, the latest recorded.
            orderBy: [{ effectiveDate: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
          }),
        ]);
        return { kind, current, next: next ? toRate(next) : null };
      }),
    );
    return { asOf, rates };
  }

  /**
   * The rate of a charge in force on a business date, or null when none had
   * been recorded by then. Phase 4 calls this with the order date when it
   * charges an order, and again for corrections to that order.
   */
  async rateOn(tx: DbClient, kind: OrderChargeKind, date: string): Promise<OrderChargeRate | null> {
    const row = await tx.orderChargeRate.findFirst({
      where: { kind, effectiveDate: { lte: dateOnlyToDb(date) } },
      include: RATE_INCLUDE,
      orderBy: IN_FORCE_ORDER,
    });
    return row ? toRate(row) : null;
  }

  async record(
    input: CreateOrderChargeRateRequest,
    context: CommandContext,
  ): Promise<OrderChargeRate> {
    const { prisma, audit } = this.deps;
    const created = await prisma.$transaction(async (tx) => {
      const row = await tx.orderChargeRate.create({
        data: {
          kind: input.kind,
          amountUsd: input.amountUsd,
          effectiveDate: dateOnlyToDb(input.effectiveDate),
          note: input.note ?? null,
          recordedByUserId: context.actor.id,
        },
        include: RATE_INCLUDE,
      });
      await audit.record(
        {
          action: 'order-charge-rate.recorded',
          entityType: 'order-charge-rate',
          entityId: row.id,
          actor: context.actor,
          request: context.request,
          metadata: {
            kind: row.kind,
            amountUsd: moneyToString(row.amountUsd),
            effectiveDate: dateOnlyFromDb(row.effectiveDate),
          },
        },
        tx,
      );
      return row;
    });
    return toRate(created);
  }
}

function toRate(row: RateRow): OrderChargeRate {
  return {
    id: row.id,
    kind: row.kind,
    amountUsd: moneyToString(row.amountUsd),
    effectiveDate: dateOnlyFromDb(row.effectiveDate),
    note: row.note,
    recordedBy: row.recordedBy ? { ...row.recordedBy } : null,
    createdAt: row.createdAt.toISOString(),
  };
}
