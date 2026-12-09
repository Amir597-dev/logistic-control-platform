import {
  CreateOrderRequestSchema,
  IdParamsSchema,
  OrderChargePreviewQuerySchema,
  OrderListQuerySchema,
  OrderNumberAvailabilityQuerySchema,
  OrderPartyOptionsQuerySchema,
  UpdateOrderRequestSchema,
} from '@lcs/contracts';
import { Router } from 'express';

import { commandContext } from '../../http/auth-context.js';
import { handle } from '../../http/handler.js';
import { requireAnyPermission, requirePermission } from '../../http/middleware/require-auth.js';
import { sendData, sendPage } from '../../http/respond.js';
import type { OrderLookupService } from './order-lookups.service.js';
import type { OrderService } from './orders.service.js';

export interface OrdersRouterDeps {
  readonly orders: OrderService;
  readonly lookups: OrderLookupService;
}

/** Orders under /api/v1/orders (Phase 4), mounted behind the `orders` module flag. */
export function createOrdersRouter({ orders, lookups }: OrdersRouterDeps): Router {
  const router = Router();

  // Fixed paths first, so they are never read as an order id.
  router.get(
    '/number-availability',
    requirePermission('orders.manage'),
    handle({ query: OrderNumberAvailabilityQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await lookups.numberAvailability(query));
    }),
  );

  router.get(
    '/charge-preview',
    requirePermission('orders.manage'),
    handle({ query: OrderChargePreviewQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await lookups.chargePreview(query));
    }),
  );

  router.get(
    '/customer-options',
    requireAnyPermission('orders.view', 'orders.manage'),
    handle({ query: OrderPartyOptionsQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await lookups.customerOptions(query));
    }),
  );

  router.get(
    '/agent-options',
    requireAnyPermission('orders.view', 'orders.manage'),
    handle({ query: OrderPartyOptionsQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await lookups.agentOptions(query));
    }),
  );

  router.get(
    '/',
    requirePermission('orders.view'),
    handle({ query: OrderListQuerySchema }, async ({ query }, _req, res) => {
      sendPage(res, await orders.list(query));
    }),
  );

  router.get(
    '/:id',
    requirePermission('orders.view'),
    handle({ params: IdParamsSchema }, async ({ params }, _req, res) => {
      sendData(res, 200, await orders.get(params.id));
    }),
  );

  router.post(
    '/',
    requirePermission('orders.manage'),
    handle({ body: CreateOrderRequestSchema }, async ({ body }, req, res) => {
      sendData(res, 201, await orders.create(body, commandContext(req)));
    }),
  );

  router.put(
    '/:id',
    requirePermission('orders.manage'),
    handle(
      { params: IdParamsSchema, body: UpdateOrderRequestSchema },
      async ({ params, body }, req, res) => {
        sendData(res, 200, await orders.update(params.id, body, commandContext(req)));
      },
    ),
  );

  return router;
}
