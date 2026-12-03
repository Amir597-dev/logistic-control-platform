import { ORDER_STATUS_DISPLAY, type OrderStatus } from '../lib/order-status';

/** Order status badge; the text label carries the meaning, colour only reinforces it. */
export function OrderStatusBadge({ status }: { readonly status: OrderStatus }) {
  const { label, className } = ORDER_STATUS_DISPLAY[status];
  return <span className={`status ${className}`}>{label}</span>;
}
