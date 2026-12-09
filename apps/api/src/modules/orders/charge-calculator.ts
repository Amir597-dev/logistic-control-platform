import { ORDER_CHARGE_LABELS, type OrderChargeKind } from '@lcs/contracts';

import { errors } from '../../lib/errors.js';
import type { DbClient } from '../../lib/prisma.js';
import type { OrderChargeRateService } from '../master-data/index.js';
import {
  type AppliedRate,
  calculateCharges,
  type ChargeBasis,
  type ChargeCalculation,
  chargeQuantities,
} from './order-charges.js';

/**
 * Prices an order with the charge rates in force on its order date (ADR
 * 0005). Used when an order is saved and for the form's preview, so both
 * always agree.
 */
export class OrderChargeCalculator {
  constructor(private readonly rates: Pick<OrderChargeRateService, 'rateOn'>) {}

  async calculate(tx: DbClient, basis: ChargeBasis, orderDate: string): Promise<ChargeCalculation> {
    const applied = new Map<OrderChargeKind, AppliedRate>();
    for (const { kind } of chargeQuantities(basis)) {
      const rate = await this.rates.rateOn(tx, kind, orderDate);
      if (!rate) {
        // Initial rates are seeded from 2000-01-01, so this means a broken setup.
        throw errors.conflict(
          `No ${ORDER_CHARGE_LABELS[kind].name} rate is in force on ${orderDate}. ` +
            'Record one under Admin › Charge rates',
        );
      }
      applied.set(kind, {
        id: rate.id,
        amountUsd: rate.amountUsd,
        effectiveDate: rate.effectiveDate,
      });
    }
    return calculateCharges(basis, applied);
  }
}
