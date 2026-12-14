import { pipeline } from 'node:stream/promises';

import {
  CreateDepositRequestSchema,
  CreateExpenseRequestSchema,
  FINANCE_FORM_FIELDS,
  FinanceAccountOptionsQuerySchema,
  FinanceAccountParamsSchema,
  FinanceConversionQuerySchema,
  FinanceOrderOptionsQuerySchema,
  HEADERS,
  IdParamsSchema,
  LEDGER_ATTACHMENT_FIELD,
  LedgerDocumentQuerySchema,
  LedgerListQuerySchema,
  ReverseLedgerEntryRequestSchema,
} from '@lcs/contracts';
import { type RequestHandler, Router } from 'express';

import { commandContext } from '../../http/auth-context.js';
import { contentDisposition } from '../../http/content-disposition.js';
import { handle } from '../../http/handler.js';
import { requireAnyPermission, requirePermission } from '../../http/middleware/require-auth.js';
import { multipartForm } from '../../http/multipart.js';
import { sendData, sendPage } from '../../http/respond.js';
import { readIdempotencyKey } from '../../platform/idempotency.js';
import type { FinanceLookupService } from './finance-lookups.service.js';
import type { LedgerService } from './ledger.service.js';

export interface FinanceRouterDeps {
  readonly ledger: LedgerService;
  readonly lookups: FinanceLookupService;
  /** Per-file upload limit (STORAGE_MAX_UPLOAD_MB). */
  readonly maxUploadBytes: number;
  /** Tighter rate limit for uploads (spec section 10). */
  readonly uploadRateLimiter: RequestHandler;
}

const SANDBOX_CSP = "sandbox; default-src 'none'; style-src 'unsafe-inline'";

/** Ledger, balances, deposits, expenses and reversals under /api/v1/finance (Phase 7). */
export function createFinanceRouter(deps: FinanceRouterDeps): Router {
  const { ledger, lookups, maxUploadBytes, uploadRateLimiter } = deps;
  const router = Router();
  const upload = (jsonField: string) =>
    multipartForm({
      jsonField,
      fileFields: [LEDGER_ATTACHMENT_FIELD],
      maxFileBytes: maxUploadBytes,
    });

  router.get(
    '/overview',
    requirePermission('finance.view'),
    handle({}, async (_input, _req, res) => {
      sendData(res, 200, await ledger.overview());
    }),
  );

  router.get(
    '/accounts',
    requireAnyPermission('finance.view', 'finance.post', 'invoices.manage'),
    handle({ query: FinanceAccountOptionsQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await lookups.accountOptions(query));
    }),
  );

  router.get(
    '/accounts/:accountType/:id',
    requireAnyPermission('finance.view', 'finance.post', 'invoices.manage'),
    handle({ params: FinanceAccountParamsSchema }, async ({ params }, _req, res) => {
      sendData(res, 200, await lookups.account(params));
    }),
  );

  router.get(
    '/conversion',
    requireAnyPermission('finance.post', 'invoices.pay'),
    handle({ query: FinanceConversionQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await lookups.conversion(query));
    }),
  );

  router.get(
    '/expense-type-options',
    requirePermission('finance.post'),
    handle({}, async (_input, _req, res) => {
      sendData(res, 200, await lookups.expenseTypeOptions());
    }),
  );

  router.get(
    '/order-options',
    requireAnyPermission('finance.post', 'invoices.manage'),
    handle({ query: FinanceOrderOptionsQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await lookups.orderOptions(query));
    }),
  );

  router.get(
    '/order-options/:id',
    requireAnyPermission('finance.post', 'invoices.manage'),
    handle({ params: IdParamsSchema }, async ({ params }, _req, res) => {
      sendData(res, 200, await lookups.order(params.id));
    }),
  );

  router.get(
    '/order-options/:id/operations',
    requirePermission('finance.post'),
    handle({ params: IdParamsSchema }, async ({ params }, _req, res) => {
      sendData(res, 200, await lookups.orderOperations(params.id));
    }),
  );

  router.get(
    '/ledger',
    requirePermission('finance.view'),
    handle({ query: LedgerListQuerySchema }, async ({ query }, _req, res) => {
      sendPage(res, await ledger.list(query));
    }),
  );

  router.get(
    '/ledger/:id',
    requirePermission('finance.view'),
    handle({ params: IdParamsSchema }, async ({ params }, _req, res) => {
      sendData(res, 200, await ledger.get(params.id));
    }),
  );

  // Downloads check the permission again on every request (spec REP 04, 7.6).
  router.get(
    '/ledger/:id/document/content',
    requirePermission('finance.view'),
    handle(
      { params: IdParamsSchema, query: LedgerDocumentQuerySchema },
      async ({ params, query }, _req, res) => {
        const document = await ledger.openDocument(params.id);
        res.status(200);
        res.setHeader('Content-Type', document.contentType);
        res.setHeader('Content-Length', String(document.sizeBytes));
        res.setHeader(
          'Content-Disposition',
          contentDisposition(query.disposition, document.fileName),
        );
        res.setHeader('Content-Security-Policy', SANDBOX_CSP);
        await pipeline(document.stream, res);
      },
    ),
  );

  router.post(
    '/deposits',
    requirePermission('finance.post'),
    uploadRateLimiter,
    upload(FINANCE_FORM_FIELDS.deposit),
    handle({ body: CreateDepositRequestSchema }, async ({ body }, req, res) => {
      const result = await ledger.createDeposit(
        body,
        req.uploads ?? [],
        commandContext(req),
        readIdempotencyKey(req),
      );
      if (result.replayed) res.setHeader(HEADERS.idempotentReplayed, 'true');
      sendData(res, 201, result.entry);
    }),
  );

  router.post(
    '/expenses',
    requirePermission('finance.post'),
    uploadRateLimiter,
    upload(FINANCE_FORM_FIELDS.expense),
    handle({ body: CreateExpenseRequestSchema }, async ({ body }, req, res) => {
      const result = await ledger.createExpense(
        body,
        req.uploads ?? [],
        commandContext(req),
        readIdempotencyKey(req),
      );
      if (result.replayed) res.setHeader(HEADERS.idempotentReplayed, 'true');
      sendData(res, 201, result.entry);
    }),
  );

  router.post(
    '/ledger/:id/reversal',
    requirePermission('finance.reverse'),
    uploadRateLimiter,
    upload(FINANCE_FORM_FIELDS.reversal),
    handle(
      { params: IdParamsSchema, body: ReverseLedgerEntryRequestSchema },
      async ({ params, body }, req, res) => {
        sendData(
          res,
          200,
          await ledger.reverse(params.id, body, req.uploads ?? [], commandContext(req)),
        );
      },
    ),
  );

  return router;
}
