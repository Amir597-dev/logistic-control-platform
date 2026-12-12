import {
  type AllocationUnit,
  BULK_QUANTITY_UNIT_LABELS,
  formatQuantityUnits,
  type OrderStatus,
  type PreShipmentStatus,
  quantityUnits,
  shipmentStatus,
  type ShipmentProgress,
  type WaybillOutput,
  type WaybillStatus,
  type WaybillSummary,
} from '@lcs/contracts';

import { formatDecimal } from '../../../lib/format';

/**
 * Text and arithmetic of the waybill screens (approved Waybill templates).
 * Quantities are decimal strings from the API: compared and summed with the
 * shared exact helpers of @lcs/contracts, never with floating point.
 */

/** Every waybill query key starts with this, so invalidating it refreshes lists and details. */
export const WAYBILLS_PATH = '/waybills';

/** "1 container", "2 containers", "400 MT", "2,000 Bags". */
export function quantityText(quantity: string, unit: AllocationUnit): string {
  if (unit === 'CONTAINER') {
    const count = formatDecimal(quantity, 0);
    return `${count} container${count === '1' ? '' : 's'}`;
  }
  return `${formatDecimal(quantity, 0)} ${BULK_QUANTITY_UNIT_LABELS[unit]}`;
}

/** A bare amount in the progress unit: "2" containers or "750 MT". */
export function amountText(value: string, unit: AllocationUnit): string {
  return unit === 'CONTAINER'
    ? formatDecimal(value, 0)
    : `${formatDecimal(value, 0)} ${BULK_QUANTITY_UNIT_LABELS[unit]}`;
}

/** "19,600 kg". */
export function formatKg(value: string): string {
  return `${formatDecimal(value, 0)} kg`;
}

/** "USD 420.00". */
export function formatUsd(value: string): string {
  return `USD ${formatDecimal(value, 2)}`;
}

/** The allocation column: "1 container", "250 MT bulk". */
export function allocationText(waybill: Pick<WaybillSummary, 'allocation'>): string {
  const { quantity, unit } = waybill.allocation;
  return unit === 'CONTAINER'
    ? quantityText(quantity, unit)
    : `${quantityText(quantity, unit)} bulk`;
}

/** "Revision 1 · Original", "Revision 2 · Corrected". */
export function revisionLabel(revision: number): string {
  return revision === 1 ? 'Revision 1 · Original' : `Revision ${String(revision)} · Corrected`;
}

export const WAYBILL_STATUS_CLASS: Readonly<Record<WaybillStatus, string>> = {
  COMMITTED: 'status-completed',
  REVERSED: 'status-danger',
};

/** The PDF column: a committed waybill's PDF is ready; a reversed one is superseded. */
export function pdfStateText(status: WaybillStatus): string {
  return status === 'COMMITTED' ? 'PDF ready' : 'Superseded';
}

/** Copies already made of a revision; the next one is a reprint when this is above zero. */
export function copiesOf(outputs: readonly WaybillOutput[], revision: number): number {
  return outputs.filter((output) => output.revision === revision).length;
}

/** "Printed 1 time", "Downloaded"... for history lines. */
export function copyTitle(output: WaybillOutput): string {
  const verb = output.purpose === 'PRINT' ? 'Printed' : 'Downloaded';
  return output.sequence === 1
    ? `${verb} (issue)`
    : `${verb} (reprint ${String(output.sequence - 1)})`;
}

/** What a new allocation does to the order, as the API will calculate it on commit. */
export interface AllocationOutcome {
  readonly valid: boolean;
  /** Shipped after commit, in the progress unit (database precision for bulk). */
  readonly shippedAfter: string;
  readonly remainingAfter: string;
  readonly statusAfter: OrderStatus;
}

/**
 * Applies `allocation` (containers or the bulk quantity) to the order's
 * progress with the shared shipment rule (spec 5.2, ADR 0008). `valid` is
 * false when it is zero or more than remains.
 */
export function allocationOutcome(
  progress: ShipmentProgress,
  allocation: string,
  preShipment: PreShipmentStatus,
): AllocationOutcome {
  let units: bigint;
  try {
    units = quantityUnits(allocation === '' ? '0' : allocation);
  } catch {
    units = -1n;
  }
  const planned = quantityUnits(progress.planned);
  const shipped = quantityUnits(progress.shipped);
  const after = shipped + (units > 0n ? units : 0n);
  const valid = units > 0n && after <= planned;
  const remaining = planned - after;
  const format = (value: bigint) =>
    progress.unit === 'CONTAINER'
      ? String(value / 10_000n)
      : formatQuantityUnits(value < 0n ? 0n : value);
  return {
    valid,
    shippedAfter: format(after),
    remainingAfter: format(remaining < 0n ? 0n : remaining),
    statusAfter: shipmentStatus(
      formatQuantityUnits(planned),
      formatQuantityUnits(after),
      preShipment,
    ),
  };
}

/** Shares of the bulk progress bar, 0-100 (display only): shipped, this waybill, remaining. */
export function barShares(
  progress: ShipmentProgress,
  allocation: string,
): { readonly shipped: number; readonly current: number; readonly remaining: number } {
  const planned = Number(progress.planned);
  if (!(planned > 0)) return { shipped: 0, current: 0, remaining: 100 };
  const shipped = Math.min(100, (Number(progress.shipped) / planned) * 100);
  const wanted = Number(allocation.replace(/,/g, ''));
  const current =
    Number.isFinite(wanted) && wanted > 0 ? Math.min(100 - shipped, (wanted / planned) * 100) : 0;
  return { shipped, current, remaining: Math.max(0, 100 - shipped - current) };
}

/**
 * The quantity typed in the bulk box as the API reads it (commas removed),
 * or null when it is not a number with at most 4 decimals.
 */
export function typedQuantity(value: string): string | null {
  const cleaned = value.trim().replace(/,/g, '');
  return /^(0|[1-9]\d{0,14})(\.\d{1,4})?$/.test(cleaned) ? cleaned : null;
}

/**
 * Default weight of a bulk waybill shipped in metric tons: the quantity in
 * kilograms ("400" MT → "400000"). Other units have no known weight.
 */
export function bulkWeightKg(quantity: string | null, unit: AllocationUnit): string | null {
  if (quantity === null || unit !== 'MT') return null;
  const kilograms = quantityUnits(quantity) * 1000n;
  return formatQuantityUnits(kilograms).replace(/\.?0+$/, '');
}

/** Sum of container weights as a plain decimal ("39200"). */
export function sumWeights(weights: readonly string[]): string {
  const total = weights.reduce((sum, weight) => sum + quantityUnits(weight), 0n);
  return formatQuantityUnits(total).replace(/\.?0+$/, '') || '0';
}
