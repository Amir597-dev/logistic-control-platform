import {
  CreateOrderRequestSchema,
  OrderAgentOptionSchema,
  OrderChargePreviewQuerySchema,
  OrderChargesSchema,
  OrderCustomerOptionSchema,
  OrderDetailSchema,
  OrderListQuerySchema,
  OrderNumberAvailabilityQuerySchema,
  OrderNumberAvailabilitySchema,
  OrderPartyOptionsQuerySchema,
  OrderSummarySchema,
  UpdateOrderRequestSchema,
} from '@lcs/contracts';
import { z } from 'zod';

import { type JsonSchema, operation, VALIDATION } from './builders.js';

const TAG = 'Orders';

const ORDER_WRITE_ERRORS = {
  '409':
    'CONFLICT (order number or container taken, a field that can no longer change, a ' +
    'Completed order) or VERSION_CONFLICT',
  '422': 'VALIDATION_ERROR (including an archived or unknown customer or agent)',
} as const;

/** Phase 4 order endpoints (spec section 7.3 "Orders", "Containers", "Service charges"). */
export function ordersPaths(): Record<string, JsonSchema> {
  return {
    '/orders': {
      get: operation({
        tag: TAG,
        summary: 'List orders (search, filter, sort, paginate)',
        description:
          'Filters combine: `status` (comma-separated), `category` (comma-separated; `NOT_SET` ' +
          'finds orders without one), `shipmentType`, `customerId`, `agentId` ' +
          'and the order date from `from` (inclusive) to `to` (exclusive). The search matches ' +
          'the order number, goods, customer code, name and company, agent name and container ' +
          'numbers. Newest order date first by default.',
        permissions: ['orders.view'],
        query: OrderListQuerySchema,
        response: OrderSummarySchema,
        page: true,
        errors: VALIDATION,
      }),
      post: operation({
        tag: TAG,
        summary: 'Create an order',
        description:
          'Starts as Pending. `shipmentType` selects the detail structure: `bulk` (quantity, ' +
          'unit and weight in tons) or `containerPlan` with optional `containers`, never both. ' +
          'Saves the File Cost and Service Charge at the rates in force on the order date. ' +
          '`category` is required; `atdRtaOperation` and `eslOperation` are accepted only for ' +
          'MULTIMODAL and `partialShipment` only for EXPORT, all optional.',
        permissions: ['orders.manage'],
        mutation: true,
        body: CreateOrderRequestSchema,
        response: OrderDetailSchema,
        status: '201',
        errors: ORDER_WRITE_ERRORS,
      }),
    },
    '/orders/number-availability': {
      get: operation({
        tag: TAG,
        summary: 'Whether an order number is free (normalised as it would be stored)',
        permissions: ['orders.manage'],
        query: OrderNumberAvailabilityQuerySchema,
        response: OrderNumberAvailabilitySchema,
        errors: VALIDATION,
      }),
    },
    '/orders/charge-preview': {
      get: operation({
        tag: TAG,
        summary: 'Automatic charges an order with these details would receive',
        permissions: ['orders.manage'],
        query: OrderChargePreviewQuerySchema,
        response: OrderChargesSchema,
        errors: VALIDATION,
      }),
    },
    '/orders/customer-options': {
      get: operation({
        tag: TAG,
        summary: 'Customers to choose on an order or filter by (at most 50)',
        permissions: ['orders.view', 'orders.manage'],
        query: OrderPartyOptionsQuerySchema,
        response: z.array(OrderCustomerOptionSchema),
        errors: VALIDATION,
      }),
    },
    '/orders/agent-options': {
      get: operation({
        tag: TAG,
        summary: 'Agents to choose on an order or filter by (at most 50)',
        permissions: ['orders.view', 'orders.manage'],
        query: OrderPartyOptionsQuerySchema,
        response: z.array(OrderAgentOptionSchema),
        errors: VALIDATION,
      }),
    },
    '/orders/{id}': {
      get: operation({
        tag: TAG,
        summary: 'Read an order with its containers, charges in force and status history',
        permissions: ['orders.view'],
        withId: true,
        response: OrderDetailSchema,
      }),
      put: operation({
        tag: TAG,
        summary: 'Save an order as edited',
        description:
          'Send the whole order with the `version` that was read. Containers with an `id` are ' +
          'kept or changed, those without are added, and active containers left out are ' +
          'removed (kept as history). The order number, customer and shipment type change ' +
          'only while Pending; a Completed order is locked. Charges are recalculated and lines ' +
          'that changed are superseded. `category` is null only for an order that never had ' +
          'one: once set it can change but not be cleared. Category fields left out are cleared.',
        permissions: ['orders.manage'],
        mutation: true,
        withId: true,
        body: UpdateOrderRequestSchema,
        response: OrderDetailSchema,
        errors: ORDER_WRITE_ERRORS,
      }),
    },
  };
}
