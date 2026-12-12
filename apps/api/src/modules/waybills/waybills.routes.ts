import {
  CorrectWaybillRequestSchema,
  CreateWaybillRequestSchema,
  HEADERS,
  IdParamsSchema,
  ReverseWaybillRequestSchema,
  WaybillListQuerySchema,
  WaybillOrderOptionsQuerySchema,
  WaybillOutputRequestSchema,
  WaybillPlaceSuggestionsQuerySchema,
} from '@lcs/contracts';
import { Router } from 'express';

import { commandContext } from '../../http/auth-context.js';
import { contentDisposition } from '../../http/content-disposition.js';
import { handle } from '../../http/handler.js';
import { requireAnyPermission, requirePermission } from '../../http/middleware/require-auth.js';
import { sendData, sendPage } from '../../http/respond.js';
import { readIdempotencyKey } from '../../platform/idempotency.js';
import type { WaybillLookupService } from './waybill-lookups.service.js';
import type { WaybillService } from './waybills.service.js';

export interface WaybillsRouterDeps {
  readonly waybills: WaybillService;
  readonly lookups: WaybillLookupService;
}

/** Response header with the copy number of a recorded PDF (2 and above are reprints). */
export const WAYBILL_COPY_HEADER = 'x-waybill-copy';

/** Waybills under /api/v1/waybills (Phase 6), mounted behind the `waybills` module flag. */
export function createWaybillsRouter({ waybills, lookups }: WaybillsRouterDeps): Router {
  const router = Router();

  // Fixed paths first, so they are never read as a waybill id.
  router.get(
    '/order-options',
    requireAnyPermission('waybills.view', 'waybills.manage'),
    handle({ query: WaybillOrderOptionsQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await lookups.orderOptions(query));
    }),
  );

  router.get(
    '/order-options/:id',
    requireAnyPermission('waybills.view', 'waybills.manage'),
    handle({ params: IdParamsSchema }, async ({ params }, _req, res) => {
      sendData(res, 200, await lookups.allocation(params.id));
    }),
  );

  router.get(
    '/place-suggestions',
    requireAnyPermission('waybills.manage', 'waybills.correct'),
    handle({ query: WaybillPlaceSuggestionsQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await lookups.placeSuggestions(query));
    }),
  );

  router.get(
    '/',
    requirePermission('waybills.view'),
    handle({ query: WaybillListQuerySchema }, async ({ query }, _req, res) => {
      sendPage(res, await waybills.list(query));
    }),
  );

  router.get(
    '/:id',
    requirePermission('waybills.view'),
    handle({ params: IdParamsSchema }, async ({ params }, _req, res) => {
      sendData(res, 200, await waybills.get(params.id));
    }),
  );

  router.get(
    '/:id/reversal-preview',
    requirePermission('waybills.reverse'),
    handle({ params: IdParamsSchema }, async ({ params }, _req, res) => {
      sendData(res, 200, await waybills.reversalPreview(params.id));
    }),
  );

  router.post(
    '/',
    requirePermission('waybills.manage'),
    handle({ body: CreateWaybillRequestSchema }, async ({ body }, req, res) => {
      const result = await waybills.create(body, commandContext(req), readIdempotencyKey(req));
      if (result.replayed) res.setHeader(HEADERS.idempotentReplayed, 'true');
      sendData(res, 201, result.waybill);
    }),
  );

  router.post(
    '/:id/corrections',
    requirePermission('waybills.correct'),
    handle(
      { params: IdParamsSchema, body: CorrectWaybillRequestSchema },
      async ({ params, body }, req, res) => {
        sendData(res, 200, await waybills.correct(params.id, body, commandContext(req)));
      },
    ),
  );

  router.post(
    '/:id/reversal',
    requirePermission('waybills.reverse'),
    handle(
      { params: IdParamsSchema, body: ReverseWaybillRequestSchema },
      async ({ params, body }, req, res) => {
        sendData(res, 200, await waybills.reverse(params.id, body, commandContext(req)));
      },
    ),
  );

  // Every copy is recorded before it is sent (spec WB 05, WB 07); the
  // permission is checked again on every request.
  router.post(
    '/:id/outputs',
    requirePermission('waybills.view'),
    handle(
      { params: IdParamsSchema, body: WaybillOutputRequestSchema },
      async ({ params, body }, req, res) => {
        const copy = await waybills.output(params.id, body, commandContext(req));
        res.status(200);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Length', String(copy.content.length));
        res.setHeader(
          'Content-Disposition',
          contentDisposition(body.purpose === 'PRINT' ? 'inline' : 'attachment', copy.fileName),
        );
        res.setHeader(WAYBILL_COPY_HEADER, String(copy.sequence));
        res.setHeader(
          'Content-Security-Policy',
          "sandbox; default-src 'none'; style-src 'unsafe-inline'",
        );
        res.end(copy.content);
      },
    ),
  );

  return router;
}
