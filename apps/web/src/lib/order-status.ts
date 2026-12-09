import { ORDER_STATUS_LABELS, ORDER_STATUSES, type OrderStatus } from '@lcs/contracts';

/**
 * Order status presentation (spec section 5.1 state machine). The same label
 * and colour are used everywhere a status appears; the statuses and their
 * labels come from the shared contract.
 */
export type { OrderStatus };

const STATUS_CLASS: Readonly<Record<OrderStatus, string>> = {
  PENDING: 'status-pending',
  PROCESSING: 'status-processing',
  GOODS_IN_FREEZONE: 'status-freezone',
  PARTIALLY_SHIPPED: 'status-partial',
  COMPLETED: 'status-completed',
};

export const ORDER_STATUS_DISPLAY: Readonly<
  Record<OrderStatus, { readonly label: string; readonly className: string }>
> = {
  PENDING: { label: ORDER_STATUS_LABELS.PENDING, className: STATUS_CLASS.PENDING },
  PROCESSING: { label: ORDER_STATUS_LABELS.PROCESSING, className: STATUS_CLASS.PROCESSING },
  GOODS_IN_FREEZONE: {
    label: ORDER_STATUS_LABELS.GOODS_IN_FREEZONE,
    className: STATUS_CLASS.GOODS_IN_FREEZONE,
  },
  PARTIALLY_SHIPPED: {
    label: ORDER_STATUS_LABELS.PARTIALLY_SHIPPED,
    className: STATUS_CLASS.PARTIALLY_SHIPPED,
  },
  COMPLETED: { label: ORDER_STATUS_LABELS.COMPLETED, className: STATUS_CLASS.COMPLETED },
};

export const ORDER_STATUS_ORDER: readonly OrderStatus[] = ORDER_STATUSES;
