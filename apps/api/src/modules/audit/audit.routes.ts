import { AuditEventListQuerySchema } from '@lcs/contracts';
import { Router } from 'express';

import { handle } from '../../http/handler.js';
import { requirePermission } from '../../http/middleware/require-auth.js';
import { sendPage } from '../../http/respond.js';
import type { AuditQueryService } from './audit-query.service.js';

/** GET /api/v1/audit-events (AUD 02), newest first. */
export function createAuditRouter(query: AuditQueryService): Router {
  const router = Router();
  router.get(
    '/',
    requirePermission('audit.view'),
    handle({ query: AuditEventListQuerySchema }, async ({ query: filters }, _req, res) => {
      sendPage(res, await query.search(filters));
    }),
  );
  return router;
}
