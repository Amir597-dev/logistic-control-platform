import { pipeline } from 'node:stream/promises';

import {
  CORRECTION_FORM_FIELD,
  CorrectionPreviewQuerySchema,
  CorrectOperationRequestSchema,
  CreateOperationRequestSchema,
  DOCUMENT_UPLOAD_FIELDS,
  DocumentContentQuerySchema,
  HEADERS,
  IdParamsSchema,
  OPERATION_FORM_FIELD,
  OperationConversionQuerySchema,
  OperationDocumentParamsSchema,
  OperationEmployeeOptionsQuerySchema,
  OperationListQuerySchema,
  OperationOrderOptionsQuerySchema,
  PaidToSuggestionsQuerySchema,
  ReferenceMatchesQuerySchema,
} from '@lcs/contracts';
import { type RequestHandler, Router } from 'express';

import { commandContext, getAuth } from '../../http/auth-context.js';
import { handle } from '../../http/handler.js';
import { requireAnyPermission, requirePermission } from '../../http/middleware/require-auth.js';
import { contentDisposition } from '../../http/content-disposition.js';
import { multipartForm } from '../../http/multipart.js';
import { sendData, sendPage } from '../../http/respond.js';
import { readIdempotencyKey } from '../../platform/idempotency.js';
import type { OperationLookupService } from './operation-lookups.service.js';
import type { OperationService } from './operations.service.js';

export interface OperationsRouterDeps {
  readonly operations: OperationService;
  readonly lookups: OperationLookupService;
  /** Per-file upload limit (STORAGE_MAX_UPLOAD_MB). */
  readonly maxUploadBytes: number;
  /** Tighter rate limit for document uploads (spec section 10). */
  readonly uploadRateLimiter: RequestHandler;
}

const FILE_FIELDS = Object.values(DOCUMENT_UPLOAD_FIELDS);

/** Operations under /api/v1/operations (Phase 5), mounted behind the `operations` module flag. */
export function createOperationsRouter(deps: OperationsRouterDeps): Router {
  const { operations, lookups, maxUploadBytes, uploadRateLimiter } = deps;
  const router = Router();

  // Fixed paths first, so they are never read as an operation id.
  router.get(
    '/order-options',
    requireAnyPermission('operations.view', 'operations.manage'),
    handle({ query: OperationOrderOptionsQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await lookups.orderOptions(query));
    }),
  );

  router.get(
    '/order-options/:id',
    requireAnyPermission('operations.view', 'operations.manage'),
    handle({ params: IdParamsSchema }, async ({ params }, _req, res) => {
      sendData(res, 200, await lookups.order(params.id));
    }),
  );

  router.get(
    '/expense-type-options',
    requirePermission('operations.manage'),
    handle({}, async (_input, _req, res) => {
      sendData(res, 200, await lookups.expenseTypeOptions());
    }),
  );

  router.get(
    '/employee-options',
    requirePermission('operations.manage'),
    handle({ query: OperationEmployeeOptionsQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await lookups.employeeOptions(query));
    }),
  );

  router.get(
    '/form-defaults',
    requireAnyPermission('operations.manage', 'operations.correct'),
    handle({}, async (_input, req, res) => {
      sendData(res, 200, await lookups.formDefaults(getAuth(req).user.id));
    }),
  );

  router.get(
    '/paid-to-suggestions',
    requireAnyPermission('operations.manage', 'operations.correct'),
    handle({ query: PaidToSuggestionsQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await lookups.paidToSuggestions(query));
    }),
  );

  router.get(
    '/reference-matches',
    requireAnyPermission('operations.manage', 'operations.correct'),
    handle({ query: ReferenceMatchesQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await lookups.referenceMatches(query));
    }),
  );

  router.get(
    '/conversion',
    requireAnyPermission('operations.manage', 'operations.correct'),
    handle({ query: OperationConversionQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await lookups.conversion(query));
    }),
  );

  router.get(
    '/',
    requirePermission('operations.view'),
    handle({ query: OperationListQuerySchema }, async ({ query }, _req, res) => {
      sendPage(res, await operations.list(query));
    }),
  );

  router.get(
    '/:id',
    requirePermission('operations.view'),
    handle({ params: IdParamsSchema }, async ({ params }, _req, res) => {
      sendData(res, 200, await operations.get(params.id));
    }),
  );

  router.get(
    '/:id/correction-preview',
    requirePermission('operations.correct'),
    handle(
      { params: IdParamsSchema, query: CorrectionPreviewQuerySchema },
      async ({ params, query }, _req, res) => {
        sendData(res, 200, await lookups.correctionPreview(params.id, query));
      },
    ),
  );

  // Downloads check the permission again on every request (spec REP 04, 7.6).
  router.get(
    '/:id/documents/:documentId/content',
    requirePermission('operations.view'),
    handle(
      { params: OperationDocumentParamsSchema, query: DocumentContentQuerySchema },
      async ({ params, query }, _req, res) => {
        const document = await operations.openDocument(params.id, params.documentId);
        res.status(200);
        res.setHeader('Content-Type', document.contentType);
        res.setHeader('Content-Length', String(document.sizeBytes));
        res.setHeader(
          'Content-Disposition',
          contentDisposition(query.disposition, document.fileName),
        );
        // A sandboxed document: no scripts, forms or plugins from the PDF's origin.
        res.setHeader(
          'Content-Security-Policy',
          "sandbox; default-src 'none'; style-src 'unsafe-inline'",
        );
        await pipeline(document.stream, res);
      },
    ),
  );

  router.post(
    '/',
    requirePermission('operations.manage'),
    uploadRateLimiter,
    multipartForm({
      jsonField: OPERATION_FORM_FIELD,
      fileFields: FILE_FIELDS,
      maxFileBytes: maxUploadBytes,
    }),
    handle({ body: CreateOperationRequestSchema }, async ({ body }, req, res) => {
      const result = await operations.create(
        body,
        req.uploads ?? [],
        commandContext(req),
        readIdempotencyKey(req),
      );
      if (result.replayed) res.setHeader(HEADERS.idempotentReplayed, 'true');
      sendData(res, 201, result.operation);
    }),
  );

  router.post(
    '/:id/documents',
    requirePermission('operations.manage'),
    uploadRateLimiter,
    multipartForm({ fileFields: FILE_FIELDS, maxFileBytes: maxUploadBytes }),
    handle({ params: IdParamsSchema }, async ({ params }, req, res) => {
      sendData(
        res,
        200,
        await operations.addDocuments(params.id, req.uploads ?? [], commandContext(req)),
      );
    }),
  );

  router.post(
    '/:id/corrections',
    requirePermission('operations.correct'),
    uploadRateLimiter,
    multipartForm({
      jsonField: CORRECTION_FORM_FIELD,
      fileFields: FILE_FIELDS,
      maxFileBytes: maxUploadBytes,
    }),
    handle(
      { params: IdParamsSchema, body: CorrectOperationRequestSchema },
      async ({ params, body }, req, res) => {
        sendData(
          res,
          200,
          await operations.correct(params.id, body, req.uploads ?? [], commandContext(req)),
        );
      },
    ),
  );

  return router;
}
