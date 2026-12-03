/**
 * Order status presentation (spec section 5.1 state machine). The same label
 * and colour are used everywhere a status appears. The API contract for orders
 * arrives in Phase 4; these identifiers match the approved state names.
 */
export type OrderStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'GOODS_IN_FREEZONE'
  | 'PARTIALLY_SHIPPED'
  | 'COMPLETED';

export const ORDER_STATUS_DISPLAY: Readonly<
  Record<OrderStatus, { readonly label: string; readonly className: string }>
> = {
  PENDING: { label: 'Pending', className: 'status-pending' },
  PROCESSING: { label: 'Processing', className: 'status-processing' },
  GOODS_IN_FREEZONE: { label: 'Goods in Freezone', className: 'status-freezone' },
  PARTIALLY_SHIPPED: { label: 'Partially Shipped', className: 'status-partial' },
  COMPLETED: { label: 'Completed', className: 'status-completed' },
};

export const ORDER_STATUS_ORDER: readonly OrderStatus[] = [
  'PENDING',
  'PROCESSING',
  'GOODS_IN_FREEZONE',
  'PARTIALLY_SHIPPED',
  'COMPLETED',
];
