import { pipeline } from 'node:stream/promises';

import {
  CreateReportExportRequestSchema,
  CustomerOperationQuerySchema,
  CustomerTransactionsQuerySchema,
  EmployeeTransactionsQuerySchema,
  ExpensesByOrderQuerySchema,
  IdParamsSchema,
  OperationExpensesQuerySchema,
  OrderDashboardQuerySchema,
  OrderExpenseLinesQuerySchema,
  REPORT_PERMISSION_CODES,
  ReportExportContentQuerySchema,
  ReportExportListQuerySchema,
  ReportOptionsQuerySchema,
  ReportPrintQuerySchema,
  ReportsOverviewQuerySchema,
} from '@lcs/contracts';
import { type RequestHandler, Router } from 'express';

import { commandContext } from '../../http/auth-context.js';
import { contentDisposition } from '../../http/content-disposition.js';
import { handle } from '../../http/handler.js';
import { requireAnyPermission, requirePermission } from '../../http/middleware/require-auth.js';
import { sendData, sendPage } from '../../http/respond.js';
import type { ReportExportService } from './report-exports.service.js';
import type { ReportService } from './reports.service.js';

export interface ReportsRouterDeps {
  readonly reports: ReportService;
  readonly exports: ReportExportService;
  /** Tighter limit for prints and exports (spec section 10). */
  readonly reportRateLimiter: RequestHandler;
}

const PDF_CSP = "sandbox; default-src 'none'; style-src 'unsafe-inline'";
const [FIRST_REPORT_CODE, ...OTHER_REPORT_CODES] = REPORT_PERMISSION_CODES;

/** Any report permission: the shared pages (overview, pickers, generated reports). */
const anyReport = (): RequestHandler => {
  if (!FIRST_REPORT_CODE) throw new Error('No report permission is defined');
  return requireAnyPermission(FIRST_REPORT_CODE, ...OTHER_REPORT_CODES);
};

/** Reports and generated report exports under /api/v1/reports (Phase 8; ADR 0010). */
export function createReportsRouter(deps: ReportsRouterDeps): Router {
  const { reports, exports, reportRateLimiter } = deps;
  const router = Router();

  router.get(
    '/overview',
    anyReport(),
    handle({ query: ReportsOverviewQuerySchema }, async ({ query }, req, res) => {
      sendData(res, 200, await reports.overview(query, commandContext(req)));
    }),
  );

  router.get(
    '/options',
    anyReport(),
    handle({ query: ReportOptionsQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await reports.options(query));
    }),
  );

  router.get(
    '/order-dashboard',
    requirePermission('reports.order-dashboard'),
    handle({ query: OrderDashboardQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await reports.orderDashboard(query));
    }),
  );

  router.get(
    '/customer-transactions',
    requirePermission('reports.customer-transactions'),
    handle({ query: CustomerTransactionsQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await reports.customerTransactions(query));
    }),
  );

  router.get(
    '/employee-transactions',
    requirePermission('reports.employee-transactions'),
    handle({ query: EmployeeTransactionsQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await reports.employeeTransactions(query));
    }),
  );

  router.get(
    '/operation-expenses',
    requirePermission('reports.operation-expenses'),
    handle({ query: OperationExpensesQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await reports.operationExpenses(query));
    }),
  );

  router.get(
    '/expenses-by-order',
    requirePermission('reports.expenses-by-order'),
    handle({ query: ExpensesByOrderQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await reports.expensesByOrder(query));
    }),
  );

  router.get(
    '/expenses-by-order/:id',
    requireAnyPermission('reports.expenses-by-order', 'reports.customer-operation'),
    handle(
      { params: IdParamsSchema, query: OrderExpenseLinesQuerySchema },
      async ({ params, query }, _req, res) => {
        sendData(res, 200, await reports.orderExpenseLines(params.id, query));
      },
    ),
  );

  router.get(
    '/customer-operation/:id',
    requirePermission('reports.customer-operation'),
    handle(
      { params: IdParamsSchema, query: CustomerOperationQuerySchema },
      async ({ params, query }, _req, res) => {
        sendData(res, 200, await reports.customerOperation(params.id, query));
      },
    ),
  );

  // Print: the report as a PDF at once, for the browser's print dialog.
  router.post(
    '/print',
    anyReport(),
    reportRateLimiter,
    handle(
      { body: CreateReportExportRequestSchema, query: ReportPrintQuerySchema },
      async ({ body, query }, req, res) => {
        const pdf = await reports.print(body, commandContext(req));
        res.status(200);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Length', String(pdf.content.length));
        res.setHeader('Content-Disposition', contentDisposition(query.disposition, pdf.fileName));
        res.setHeader('Content-Security-Policy', PDF_CSP);
        res.end(pdf.content);
      },
    ),
  );

  router.post(
    '/exports',
    anyReport(),
    reportRateLimiter,
    handle({ body: CreateReportExportRequestSchema }, async ({ body }, req, res) => {
      const created = await exports.create(body, commandContext(req));
      sendData(res, created.reused === true ? 200 : 201, created);
    }),
  );

  router.get(
    '/exports',
    anyReport(),
    handle({ query: ReportExportListQuerySchema }, async ({ query }, req, res) => {
      sendPage(res, await exports.list(query, commandContext(req)));
    }),
  );

  router.get(
    '/exports/overview',
    anyReport(),
    handle({ query: ReportExportListQuerySchema }, async ({ query }, req, res) => {
      sendData(res, 200, await exports.overview(query, commandContext(req)));
    }),
  );

  router.get(
    '/exports/:id',
    anyReport(),
    handle({ params: IdParamsSchema }, async ({ params }, req, res) => {
      sendData(res, 200, await exports.get(params.id, commandContext(req)));
    }),
  );

  router.post(
    '/exports/:id/retry',
    anyReport(),
    reportRateLimiter,
    handle({ params: IdParamsSchema }, async ({ params }, req, res) => {
      sendData(res, 200, await exports.retry(params.id, commandContext(req)));
    }),
  );

  // Downloads check the report's permission again on every request (REP 04).
  router.get(
    '/exports/:id/content',
    anyReport(),
    handle(
      { params: IdParamsSchema, query: ReportExportContentQuerySchema },
      async ({ params, query }, req, res) => {
        const file = await exports.openContent(params.id, commandContext(req));
        res.status(200);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Length', String(file.sizeBytes));
        res.setHeader('Content-Disposition', contentDisposition(query.disposition, file.fileName));
        res.setHeader('Content-Security-Policy', PDF_CSP);
        await pipeline(file.stream, res);
      },
    ),
  );

  return router;
}
