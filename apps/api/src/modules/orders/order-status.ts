import type { OrderEditRules, OrderStatus } from '@lcs/contracts';

/**
 * Order state machine (spec section 5.1). Operations (Phase 5) and waybills
 * (Phase 6) drive the transitions; Phase 4 creates orders as Pending. The
 * `orders_check_write` database trigger enforces the same table, so an
 * invalid transition can never be stored (spec ORD 08).
 */
export const ORDER_STATUS_TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  // The first posted operation.
  PENDING: ['PROCESSING'],
  // A posted No9 Approved operation.
  PROCESSING: ['GOODS_IN_FREEZONE'],
  // A posted waybill ships part or all of the requirement.
  GOODS_IN_FREEZONE: ['PARTIALLY_SHIPPED', 'COMPLETED'],
  // Further waybills complete the requirement.
  PARTIALLY_SHIPPED: ['COMPLETED'],
  // Exceptional reopen with a reason and elevated permission (Phase 6).
  COMPLETED: ['PROCESSING', 'GOODS_IN_FREEZONE'],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_STATUS_TRANSITIONS[from].includes(to);
}

/**
 * What an update may change in each status (ADR 0006):
 *  - a Completed order is locked (spec ORD 10);
 *  - the order number, customer and shipment type change only while
 *    Pending: from Processing on, operations exist whose File Numbers carry
 *    the customer's initials (ADR 0005), and the shipment is under way.
 */
export function orderEditRules(status: OrderStatus): OrderEditRules {
  const open = status !== 'COMPLETED';
  const pending = status === 'PENDING';
  return { order: open, orderNumber: pending, customer: pending, shipmentType: pending };
}
