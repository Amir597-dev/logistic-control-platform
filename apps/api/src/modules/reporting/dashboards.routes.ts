import {
  AdminDashboardQuerySchema,
  FinanceDashboardQuerySchema,
  OperationsDashboardQuerySchema,
} from '@lcs/contracts';
import { Router } from 'express';

import { commandContext } from '../../http/auth-context.js';
import { handle } from '../../http/handler.js';
import { requirePermission } from '../../http/middleware/require-auth.js';
import { sendData } from '../../http/respond.js';
import type { DashboardService } from './dashboards.service.js';

/** Role dashboards of the home page under /api/v1/dashboards (Phase 8; ADR 0010). */
export function createDashboardsRouter(dashboards: DashboardService): Router {
  const router = Router();

  router.get(
    '/operations',
    requirePermission('dashboard.operations'),
    handle({ query: OperationsDashboardQuerySchema }, async ({ query }, req, res) => {
      sendData(res, 200, await dashboards.operations(query, commandContext(req)));
    }),
  );

  router.get(
    '/finance',
    requirePermission('dashboard.finance'),
    handle({ query: FinanceDashboardQuerySchema }, async ({ query }, req, res) => {
      sendData(res, 200, await dashboards.finance(query, commandContext(req)));
    }),
  );

  router.get(
    '/admin',
    requirePermission('dashboard.admin'),
    handle({ query: AdminDashboardQuerySchema }, async ({ query }, req, res) => {
      sendData(res, 200, await dashboards.admin(query, commandContext(req)));
    }),
  );

  return router;
}
