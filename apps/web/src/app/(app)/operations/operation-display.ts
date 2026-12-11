import {
  BULK_QUANTITY_UNIT_LABELS,
  type DocumentPackage,
  type ExpenseTypeSystemKey,
  type OperationOrder,
  operationStatusPath,
  type OrderStatus,
} from '@lcs/contracts';

import { formatDecimal } from '../../../lib/format';

/**
 * Text shown for operations on the list, form and detail (approved Operation
 * templates). Amounts are decimal strings from the API: formatted here, never
 * calculated with floating point.
 */

/** Every operation query key starts with this, so invalidating it refreshes lists and details. */
export const OPERATIONS_PATH = '/operations';

/** "DJF 88,500" (whole francs) or "DJF 88,500.50". */
export function formatDjf(value: string): string {
  return `DJF ${formatDecimal(value, 0)}`;
}

/** "USD 500.00" (cents always shown, as in the templates). */
export function formatUsdCents(value: string): string {
  return `USD ${formatDecimal(value, 2)}`;
}

/** "177.00 DJF per USD". */
export function rateText(unitsPerUsd: string): string {
  return `${formatDecimal(unitsPerUsd, 2)} DJF per USD`;
}

/** "+DJF 1,770" / "−USD 10.00": the change a correction makes. */
export function signedAmount(value: string, currency: 'DJF' | 'USD'): string {
  const negative = value.startsWith('-');
  const magnitude = negative ? value.slice(1) : value;
  const formatted = currency === 'DJF' ? formatDjf(magnitude) : formatUsdCents(magnitude);
  if (/^0*(\.0*)?$/.test(magnitude)) return formatted;
  return `${negative ? '−' : '+'}${formatted}`;
}

/** The order bar's cargo: "2 × 40 ft — Packaging materials" or "1,000 MT — Bulk Cement". */
export function orderCargoText(
  order: Pick<OperationOrder, 'containerPlan' | 'bulk' | 'goodsDescription'>,
): string {
  if (order.containerPlan) {
    const { planned20ft, planned40ft } = order.containerPlan;
    const plan = [
      planned20ft > 0 ? `${String(planned20ft)} × 20 ft` : null,
      planned40ft > 0 ? `${String(planned40ft)} × 40 ft` : null,
    ]
      .filter((part) => part !== null)
      .join(', ');
    return `${plan} — ${order.goodsDescription}`;
  }
  if (order.bulk) {
    return `${formatDecimal(order.bulk.quantity, 0)} ${BULK_QUANTITY_UNIT_LABELS[order.bulk.quantityUnit]} — ${order.goodsDescription}`;
  }
  return order.goodsDescription;
}

/** "Posted" for version 1, "Corrected (v2)" afterwards. */
export function operationStateLabel(version: number): string {
  return version > 1 ? `Corrected (v${String(version)})` : 'Posted';
}

/** "2/4" documents uploaded. */
export function documentCountText(documents: DocumentPackage): string {
  return `${String(documents.uploaded)}/${String(documents.total)}`;
}

/** "1.2 MB" / "640 KB". */
export function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    const megabytes = bytes / (1024 * 1024);
    return `${Number.isInteger(megabytes) ? String(megabytes) : megabytes.toFixed(1)} MB`;
  }
  return `${String(Math.max(1, Math.round(bytes / 1024)))} KB`;
}

/**
 * What posting an operation of this expense type would do to an order in
 * this status (the shared rule of spec OPS 07): the statuses it passes
 * through, empty when nothing changes. The API applies the same rule.
 */
export function postingPath(
  status: OrderStatus,
  systemKey: ExpenseTypeSystemKey | null | undefined,
): readonly OrderStatus[] {
  if (status === 'COMPLETED') return [];
  return operationStatusPath(status, systemKey === 'NO9_APPROVED');
}

/** Same-origin link to a stored document; the API checks permission on every download. */
export function documentContentUrl(
  operationId: string,
  documentId: string,
  disposition: 'attachment' | 'inline' = 'attachment',
): string {
  const base = `/api/v1${OPERATIONS_PATH}/${operationId}/documents/${documentId}/content`;
  return disposition === 'inline' ? `${base}?disposition=inline` : base;
}
