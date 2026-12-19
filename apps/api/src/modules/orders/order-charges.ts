import { ORDER_CHARGE_KINDS, type OrderChargeKind, type ShipmentType } from '@lcs/contracts';

import { Prisma } from '../../lib/prisma.js';

/**
 * Automatic order charges (spec OPS 06; client decisions 2026-12-08, ADR 0005):
 *  - File Cost: once per order;
 *  - Service Charge: per planned 20-foot and 40-foot container, or per ton of
 *    a bulk order's weight (to 3 decimals, never rounded).
 * Amounts are the quantity times the USD rate in force on the order date,
 * rounded half up to cents with decimal arithmetic (spec FIN 04; ADR 0013). The
 * database checks the same formula on every stored line.
 */

/** What the charges of an order depend on. */
export interface ChargeBasis {
  readonly shipmentType: ShipmentType;
  readonly planned20ft: number;
  readonly planned40ft: number;
  /** Bulk weight in tons as a decimal string; null adds no bulk line. */
  readonly weightTons: string | null;
}

/** A charge rate as applied: its id is kept on the charge line for traceability. */
export interface AppliedRate {
  readonly id: string;
  readonly amountUsd: string;
  readonly effectiveDate: string;
}

export interface ChargeLine {
  readonly kind: OrderChargeKind;
  readonly quantity: Prisma.Decimal;
  readonly rateUsd: Prisma.Decimal;
  readonly amountUsd: Prisma.Decimal;
  readonly rate: AppliedRate;
}

export interface ChargeCalculation {
  readonly lines: readonly ChargeLine[];
  readonly totalUsd: Prisma.Decimal;
}

/** Money is stored in whole cents (ADR 0013). */
const AMOUNT_DECIMALS = 2;

/** The charges an order receives and the quantity of each, in display order. */
export function chargeQuantities(
  basis: ChargeBasis,
): readonly { readonly kind: OrderChargeKind; readonly quantity: Prisma.Decimal }[] {
  const quantities: { kind: OrderChargeKind; quantity: Prisma.Decimal }[] = [
    { kind: 'FILE_COST', quantity: new Prisma.Decimal(1) },
  ];
  if (basis.shipmentType === 'CONTAINER') {
    if (basis.planned20ft > 0) {
      quantities.push({
        kind: 'SERVICE_CHARGE_20FT',
        quantity: new Prisma.Decimal(basis.planned20ft),
      });
    }
    if (basis.planned40ft > 0) {
      quantities.push({
        kind: 'SERVICE_CHARGE_40FT',
        quantity: new Prisma.Decimal(basis.planned40ft),
      });
    }
  } else if (basis.weightTons !== null) {
    quantities.push({
      kind: 'SERVICE_CHARGE_BULK_TON',
      quantity: new Prisma.Decimal(basis.weightTons),
    });
  }
  return quantities;
}

/** Quantity × rate, rounded half up to cents (the database's `round(…, 2)`). */
export function chargeAmount(quantity: Prisma.Decimal, rateUsd: Prisma.Decimal): Prisma.Decimal {
  return quantity.mul(rateUsd).toDecimalPlaces(AMOUNT_DECIMALS, Prisma.Decimal.ROUND_HALF_UP);
}

/**
 * Calculates every charge line of an order. `rates` must hold a rate for each
 * kind {@link chargeQuantities} returns.
 */
export function calculateCharges(
  basis: ChargeBasis,
  rates: ReadonlyMap<OrderChargeKind, AppliedRate>,
): ChargeCalculation {
  const lines = chargeQuantities(basis).map(({ kind, quantity }) => {
    const rate = rates.get(kind);
    if (!rate) throw new Error(`No ${kind} rate supplied`);
    const rateUsd = new Prisma.Decimal(rate.amountUsd);
    return { kind, quantity, rateUsd, amountUsd: chargeAmount(quantity, rateUsd), rate };
  });
  return { lines, totalUsd: sumAmounts(lines.map((line) => line.amountUsd)) };
}

export function sumAmounts(amounts: readonly Prisma.Decimal[]): Prisma.Decimal {
  return amounts.reduce((total, amount) => total.plus(amount), new Prisma.Decimal(0));
}

/** Display order of charge lines: the catalogue order (File Cost first). */
export function compareChargeKinds(a: OrderChargeKind, b: OrderChargeKind): number {
  return ORDER_CHARGE_KINDS.indexOf(a) - ORDER_CHARGE_KINDS.indexOf(b);
}
