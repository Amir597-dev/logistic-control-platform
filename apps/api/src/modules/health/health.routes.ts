import { Router } from 'express';

import { handle } from '../../http/handler.js';
import { sendData } from '../../http/respond.js';
import type { HealthService } from './health.service.js';

/** GET /api/v1/health/live and /api/v1/health/ready (no authentication, no business data). */
export function createHealthRouter(health: HealthService): Router {
  const router = Router();

  router.get(
    '/live',
    handle({}, (_input, _req, res) => {
      sendData(res, 200, health.liveness());
    }),
  );

  router.get(
    '/ready',
    handle({}, async (_input, _req, res) => {
      const readiness = await health.readiness();
      sendData(res, readiness.status === 'ready' ? 200 : 503, readiness);
    }),
  );

  return router;
}
