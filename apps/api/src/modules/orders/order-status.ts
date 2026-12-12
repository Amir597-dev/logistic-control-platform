import type { OrderEditRules, OrderStatus } from '@lcs/contracts';

/**
 * Order state machine (spec section 5.1; ADR 0008). Operations (Phase 5) move
 * an order to Processing and Goods in Freezone; committed waybills (Phase 6)
 * decide Partially Shipped and Completed, from Processing on, and a waybill
 * reversal moves the order back to what its remaining waybills call for. The
 * `orders_check_write` database trigger enforces the same table, so an
 * invalid transition can never be stored (spec ORD 08).
 */
export const ORDER_STATUS_TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  // The first posted operation.
  PENDING: ['PROCESSING'],
  // A posted No9 Approved operation, or a committed waybill (ADR 0008).
  PROCESSING: ['GOODS_IN_FREEZONE', 'PARTIALLY_SHIPPED', 'COMPLETED'],
  // A committed waybill ships part or all of the requirement.
  GOODS_IN_FREEZONE: ['PARTIALLY_SHIPPED', 'COMPLETED'],
  // Further waybills complete the requirement; reversing every waybill
  // returns the order to its pre-shipment status.
  PARTIALLY_SHIPPED: ['COMPLETED', 'PROCESSING', 'GOODS_IN_FREEZONE'],
  // Only a waybill reversal reopens a Completed order (ADR 0008).
  COMPLETED: ['PARTIALLY_SHIPPED', 'PROCESSING', 'GOODS_IN_FREEZONE'],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_STATUS_TRANSITIONS[from].includes(to);
}

/**
 * What an update may change (ADR 0006, ADR 0008):
 *  - a Completed order is locked (spec ORD 10);
 *  - the order number, customer and shipment type change only while
 *    Pending: from Processing on, operations exist whose File Numbers carry
 *    the customer's initials (ADR 0005), and the shipment is under way;
 *  - the planned container counts and the bulk quantity and unit lock once a
 *    committed waybill ships part of the order.
 */
export function orderEditRules(status: OrderStatus, hasShipments: boolean): OrderEditRules {
  const open = status !== 'COMPLETED';
  const pending = status === 'PENDING';
  return {
    order: open,
    orderNumber: pending,
    customer: pending,
    shipmentType: pending,
    shipmentTotals: open && !hasShipments,
  };
}
