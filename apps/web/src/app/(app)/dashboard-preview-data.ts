import type { OrderStatus } from '../../lib/order-status';

/**
 * LAYOUT PREVIEW DATA - taken from the approved dashboard templates.
 *
 * The dashboard is display-only in this phase. These fixed values show the
 * layout to the client; they are replaced by live API data when the
 * dashboard and its order queries are built (implementation plan, Phase 8).
 * Nothing here is read from or written to the database.
 */

export const PREVIEW_STATUS_COUNTS: Readonly<Record<OrderStatus, number>> = {
  PENDING: 12,
  PROCESSING: 18,
  GOODS_IN_FREEZONE: 7,
  PARTIALLY_SHIPPED: 9,
  COMPLETED: 78,
};

export type NextAction =
  | 'create-waybill'
  | 'ship-remaining'
  | 'upload-invoice'
  | 'review-documents';

export interface PreviewOrder {
  readonly orderNumber: string;
  readonly customer: string;
  /** Short cargo line for cards, e.g. "2 × 20 ft – Fertilizer". */
  readonly cargoShort: string;
  /** Full cargo line for the desktop table. */
  readonly cargo: string;
  readonly status: OrderStatus;
  readonly lastActivity: string;
  readonly age: string;
  readonly nextAction: NextAction;
}

export const PREVIEW_ORDERS: readonly PreviewOrder[] = [
  {
    orderNumber: 'BL-DJ-2611268',
    customer: 'EthioAgri Imports PLC',
    cargoShort: '2 × 20 ft – Fertilizer',
    cargo: '2 × 20 ft – Fertilizer',
    status: 'GOODS_IN_FREEZONE',
    lastActivity: '01 Dec 2026',
    age: 'In freezone for 1 day',
    nextAction: 'create-waybill',
  },
  {
    orderNumber: 'BL-DJ-2611259',
    customer: 'Dire Industrial Works SC',
    cargoShort: '1 × 40 ft',
    cargo: '1 × 40 ft – Industrial equipment',
    status: 'PARTIALLY_SHIPPED',
    lastActivity: '30 Nov 2026',
    age: 'Updated 2 days ago',
    nextAction: 'ship-remaining',
  },
  {
    orderNumber: 'BL-DJ-2611235',
    customer: 'Sheger Food Importers',
    cargoShort: '1 × 20 ft',
    cargo: '1 × 20 ft – Food ingredients',
    status: 'PENDING',
    lastActivity: '28 Nov 2026',
    age: 'Pending for 4 days',
    nextAction: 'upload-invoice',
  },
  {
    orderNumber: 'BL-DJ-2611279',
    customer: 'Horizon Trading PLC',
    cargoShort: '1 × 40 ft – Machinery',
    cargo: '1 × 40 ft – Machinery',
    status: 'PROCESSING',
    lastActivity: '01 Dec 2026',
    age: 'Processing for 1 day',
    nextAction: 'review-documents',
  },
  {
    orderNumber: 'BL-DJ-2611284',
    customer: 'Abyssinia Cement PLC',
    cargoShort: 'Bulk – Cement, 1,000 MT',
    cargo: 'Bulk Cargo – Cement – 1,000 MT',
    status: 'PENDING',
    lastActivity: '02 Dec 2026',
    age: 'Pending for 0 days',
    nextAction: 'create-waybill',
  },
  {
    orderNumber: 'BL-DJ-2611248',
    customer: 'Bole Beverages PLC',
    cargoShort: '2 × 40 ft – Packaging materials',
    cargo: '2 × 40 ft – Packaging materials',
    status: 'PROCESSING',
    lastActivity: '29 Nov 2026',
    age: 'Processing for 3 days',
    nextAction: 'review-documents',
  },
];

export interface PreviewException {
  readonly title: string;
  readonly orderNumber: string;
  readonly age: string;
  readonly severity: 'blocking' | 'attention';
}

export const PREVIEW_EXCEPTIONS: readonly PreviewException[] = [
  {
    title: 'Missing required PDF invoice attachment',
    orderNumber: 'BL-DJ-2611268',
    age: 'Age: 1 day',
    severity: 'blocking',
  },
  {
    title: 'Stalled order over 48 hours',
    orderNumber: 'BL-DJ-2611235',
    age: 'Age: 4 days',
    severity: 'attention',
  },
  {
    title: 'Quantity mismatch',
    orderNumber: 'BL-DJ-2611259',
    age: 'Age: 2 days',
    severity: 'attention',
  },
  {
    title: 'Failed document scan',
    orderNumber: 'BL-DJ-2611248',
    age: 'Age: 1 day',
    severity: 'attention',
  },
];
