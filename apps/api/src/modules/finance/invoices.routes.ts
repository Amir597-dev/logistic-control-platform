import {
  CancelInvoiceRequestSchema,
  CreateInvoiceRequestSchema,
  FINANCE_FORM_FIELDS,
  HEADERS,
  IdParamsSchema,
  InvoiceDraftQuerySchema,
  InvoiceListQuerySchema,
  InvoicePdfQuerySchema,
  LEDGER_ATTACHMENT_FIELD,
  RecordPaymentRequestSchema,
} from '@lcs/contracts';
import { type RequestHandler, Router } from 'express';

import { commandContext } from '../../http/auth-context.js';
import { contentDisposition } from '../../http/content-disposition.js';
import { handle } from '../../http/handler.js';
import { requireAnyPermission, requirePermission } from '../../http/middleware/require-auth.js';
import { multipartForm } from '../../http/multipart.js';
import { sendData, sendPage } from '../../http/respond.js';
import { readIdempotencyKey } from '../../platform/idempotency.js';
import type { InvoiceService } from './invoices.service.js';

export interface InvoicesRouterDeps {
  readonly invoices: InvoiceService;
  readonly maxUploadBytes: number;
  readonly uploadRateLimiter: RequestHandler;
}

/** Internal invoices and their payments under /api/v1/invoices (Phase 7). */
export function createInvoicesRouter(deps: InvoicesRouterDeps): Router {
  const { invoices, maxUploadBytes, uploadRateLimiter } = deps;
  const router = Router();

  // Fixed paths first, so they are never read as an invoice id.
  router.get(
    '/overview',
    requirePermission('invoices.view'),
    handle({}, async (_input, _req, res) => {
      sendData(res, 200, await invoices.overview());
    }),
  );

  router.get(
    '/draft',
    requireAnyPermission('invoices.view', 'invoices.manage'),
    handle({ query: InvoiceDraftQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await invoices.draft(query.orderId));
    }),
  );

  router.get(
    '/',
    requirePermission('invoices.view'),
    handle({ query: InvoiceListQuerySchema }, async ({ query }, _req, res) => {
      sendPage(res, await invoices.list(query));
    }),
  );

  router.get(
    '/:id',
    requirePermission('invoices.view'),
    handle({ params: IdParamsSchema }, async ({ params }, _req, res) => {
      sendData(res, 200, await invoices.get(params.id));
    }),
  );

  // Rendered on request; the permission is checked on every request (REP 04).
  router.get(
    '/:id/pdf',
    requirePermission('invoices.view'),
    handle(
      { params: IdParamsSchema, query: InvoicePdfQuerySchema },
      async ({ params, query }, req, res) => {
        const pdf = await invoices.pdf(params.id, commandContext(req));
        res.status(200);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Length', String(pdf.content.length));
        res.setHeader('Content-Disposition', contentDisposition(query.disposition, pdf.fileName));
        res.setHeader(
          'Content-Security-Policy',
          "sandbox; default-src 'none'; style-src 'unsafe-inline'",
        );
        res.end(pdf.content);
      },
    ),
  );

  router.post(
    '/',
    requirePermission('invoices.manage'),
    handle({ body: CreateInvoiceRequestSchema }, async ({ body }, req, res) => {
      const result = await invoices.create(body, commandContext(req), readIdempotencyKey(req));
      if (result.replayed) res.setHeader(HEADERS.idempotentReplayed, 'true');
      sendData(res, 201, result.invoice);
    }),
  );

  router.post(
    '/:id/cancellation',
    requirePermission('invoices.manage'),
    handle(
      { params: IdParamsSchema, body: CancelInvoiceRequestSchema },
      async ({ params, body }, req, res) => {
        sendData(res, 200, await invoices.cancel(params.id, body, commandContext(req)));
      },
    ),
  );

  router.post(
    '/:id/payments',
    requirePermission('invoices.pay'),
    uploadRateLimiter,
    multipartForm({
      jsonField: FINANCE_FORM_FIELDS.payment,
      fileFields: [LEDGER_ATTACHMENT_FIELD],
      maxFileBytes: maxUploadBytes,
    }),
    handle(
      { params: IdParamsSchema, body: RecordPaymentRequestSchema },
      async ({ params, body }, req, res) => {
        const result = await invoices.recordPayment(
          params.id,
          body,
          req.uploads ?? [],
          commandContext(req),
          readIdempotencyKey(req),
        );
        if (result.replayed) res.setHeader(HEADERS.idempotentReplayed, 'true');
        sendData(res, 201, result.invoice);
      },
    ),
  );

  return router;
}
