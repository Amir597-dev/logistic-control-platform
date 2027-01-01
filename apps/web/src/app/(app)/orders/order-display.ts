import {
  BULK_QUANTITY_UNIT_LABELS,
  NOT_SET_LABEL,
  ORDER_CATEGORY_CODES,
  ORDER_CATEGORY_FIELD_LABELS,
  ORDER_CATEGORY_LABELS,
  type OrderAgentRef,
  type OrderCategory,
  type OrderChargeLine,
  type OrderCustomerRef,
  type OrderDetail,
  type OrderStatus,
  type OrderSummary,
  type ShipmentProgress,
} from '@lcs/contracts';

import { formatDecimal } from '../../../lib/format';

/**
 * Text shown for orders on the list, detail and form (approved templates).
 * Amounts are decimal strings from the API; they are formatted, never
 * calculated with floating point.
 */

/** "USD 6,030" or "USD 6,003.75". */
export function formatUsd(value: string): string {
  return `USD ${formatDecimal(value, 0)}`;
}

/** "CUS-00014 · Almaz Bekele · EthioAgri Imports PLC" (client combo box). */
export function customerLabel(customer: Omit<OrderCustomerRef, 'id'>): string {
  return `${customer.code} · ${customer.customerName} · ${customer.companyName}`;
}

export function agentLabel(agent: Pick<OrderAgentRef, 'name'>): string {
  return agent.name;
}

/** "Multimodal" on lists, or "Not set". */
export function categoryLabel(category: OrderCategory | null): string {
  return category === null ? NOT_SET_LABEL : ORDER_CATEGORY_LABELS[category];
}

/** "Multimodal (ATD)": the name with the code the staff use. */
export function categoryWithCode(category: OrderCategory): string {
  return `${ORDER_CATEGORY_LABELS[category]} (${ORDER_CATEGORY_CODES[category]})`;
}

/** The category and only the fields that category has, for the detail screen and the preview. */
export function categoryRows(
  order: Pick<OrderDetail, 'category' | 'atdRtaOperation' | 'eslOperation' | 'partialShipment'>,
): readonly { readonly label: string; readonly value: string }[] {
  const rows = [
    {
      label: 'Category',
      value: order.category === null ? NOT_SET_LABEL : categoryWithCode(order.category),
    },
  ];
  if (order.category === 'MULTIMODAL') {
    rows.push(
      {
        label: ORDER_CATEGORY_FIELD_LABELS.atdRtaOperation,
        value: order.atdRtaOperation ?? NOT_SET_LABEL,
      },
      {
        label: ORDER_CATEGORY_FIELD_LABELS.eslOperation,
        value: order.eslOperation ?? NOT_SET_LABEL,
      },
    );
  }
  if (order.category === 'EXPORT') {
    rows.push({
      label: ORDER_CATEGORY_FIELD_LABELS.partialShipment,
      value: order.partialShipment === null ? NOT_SET_LABEL : order.partialShipment ? 'Yes' : 'No',
    });
  }
  return rows;
}

/** "Container MSCU-663201-4": why an order picker found the order; undefined for other matches. */
export function containerMatchText(match: {
  readonly matchedContainer: string | null;
}): string | undefined {
  return match.matchedContainer === null ? undefined : `Container ${match.matchedContainer}`;
}

/** The plan in words: "2 × 20 ft, 1 × 40 ft" or "1,000 MT". */
export function planText(order: Pick<OrderSummary, 'containerPlan' | 'bulk'>): string {
  if (order.containerPlan) {
    const { planned20ft, planned40ft } = order.containerPlan;
    return [
      planned20ft > 0 ? `${String(planned20ft)} × 20 ft` : null,
      planned40ft > 0 ? `${String(planned40ft)} × 40 ft` : null,
    ]
      .filter((part) => part !== null)
      .join(', ');
  }
  if (order.bulk) {
    return `${formatDecimal(order.bulk.quantity, 0)} ${BULK_QUANTITY_UNIT_LABELS[order.bulk.quantityUnit]}`;
  }
  return '';
}

/** Shipment column: "2 × 20 ft Fertilizer" for containers, the goods for bulk ("Bulk Cement"). */
export function shipmentText(
  order: Pick<OrderSummary, 'containerPlan' | 'bulk' | 'goodsDescription'>,
): string {
  return order.containerPlan
    ? `${planText(order)} ${order.goodsDescription}`
    : order.goodsDescription;
}

/** A planned, shipped or remaining amount: "2" containers or "1,000 MT". */
export function progressAmount(progress: ShipmentProgress, value: string): string {
  if (progress.unit === 'CONTAINER') return formatDecimal(value, 0);
  return `${formatDecimal(value, 0)} ${BULK_QUANTITY_UNIT_LABELS[progress.unit]}`;
}

/** "1 of 2 waybilled" for containers, "0 of 1,000 MT shipped" for bulk. */
export function progressSummary(progress: ShipmentProgress): string {
  const shipped = formatDecimal(progress.shipped, 0);
  return progress.unit === 'CONTAINER'
    ? `${shipped} of ${formatDecimal(progress.planned, 0)} waybilled`
    : `${shipped} of ${progressAmount(progress, progress.planned)} shipped`;
}

/** Shipped share for the progress bar, 0-100 (display only). */
export function progressPercent(progress: ShipmentProgress): number {
  const planned = Number(progress.planned);
  if (!(planned > 0)) return 0;
  return Math.min(100, Math.max(0, Math.round((Number(progress.shipped) / planned) * 100)));
}

/** "File Cost" or "Service Charge" with "2 × 20 ft at USD 250" / "1,000.5 tons at USD 6". */
export function chargeLineText(line: OrderChargeLine): {
  readonly label: string;
  readonly detail: string | null;
} {
  const quantity = formatDecimal(line.quantity, 0);
  const rate = formatUsd(line.rateUsd);
  switch (line.kind) {
    case 'FILE_COST':
      return { label: 'File Cost', detail: null };
    case 'SERVICE_CHARGE_20FT':
      return { label: 'Service Charge', detail: `${quantity} × 20 ft at ${rate}` };
    case 'SERVICE_CHARGE_40FT':
      return { label: 'Service Charge', detail: `${quantity} × 40 ft at ${rate}` };
    case 'SERVICE_CHARGE_BULK_TON':
      return {
        label: 'Service Charge',
        detail: `${quantity} ${line.quantity === '1.0000' ? 'ton' : 'tons'} at ${rate}`,
      };
  }
}

export interface StatusStep {
  readonly status: OrderStatus;
  readonly reached: boolean;
  readonly current: boolean;
}

/**
 * Steps of the status stepper: Pending, Processing, Goods in Freezone and
 * Completed (spec 5.1), with Partially Shipped only for an order that is or
 * was partially shipped. Steps up to the current status are reached.
 */
export function statusSteps(
  status: OrderStatus,
  history: readonly OrderStatus[],
): readonly StatusStep[] {
  const partial = status === 'PARTIALLY_SHIPPED' || history.includes('PARTIALLY_SHIPPED');
  // Waybills ship orders from Processing on (ADR 0008): an order that shipped
  // without a No9 Approved operation never was in Goods in Freezone.
  const shipped =
    status === 'PARTIALLY_SHIPPED' ||
    status === 'COMPLETED' ||
    history.includes('PARTIALLY_SHIPPED') ||
    history.includes('COMPLETED');
  const freezone =
    status === 'GOODS_IN_FREEZONE' || history.includes('GOODS_IN_FREEZONE') || !shipped;
  const path: OrderStatus[] = [
    'PENDING',
    'PROCESSING',
    ...(freezone ? (['GOODS_IN_FREEZONE'] as const) : []),
    ...(partial ? (['PARTIALLY_SHIPPED'] as const) : []),
    'COMPLETED',
  ];
  const currentIndex = path.indexOf(status);
  return path.map((step, index) => ({
    status: step,
    reached: index <= currentIndex,
    current: index === currentIndex,
  }));
}
