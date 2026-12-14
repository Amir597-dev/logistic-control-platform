import {
  AdminDashboardQuerySchema,
  AdminDashboardSchema,
  CreateReportExportRequestSchema,
  CustomerOperationQuerySchema,
  CustomerOperationReportSchema,
  CustomerTransactionsQuerySchema,
  EmployeeTransactionsQuerySchema,
  ExpensesByOrderQuerySchema,
  ExpensesByOrderReportSchema,
  FinanceDashboardQuerySchema,
  FinanceDashboardSchema,
  OperationExpenseReportSchema,
  OperationExpensesQuerySchema,
  OperationsDashboardQuerySchema,
  OperationsDashboardSchema,
  OrderDashboardQuerySchema,
  OrderDashboardSchema,
  OrderExpenseLinesQuerySchema,
  OrderExpenseLinesSchema,
  REPORT_PERMISSION_CODES,
  ReportExportContentQuerySchema,
  ReportExportListQuerySchema,
  ReportExportOverviewSchema,
  ReportExportSchema,
  ReportOptionSchema,
  ReportOptionsQuerySchema,
  ReportPrintQuerySchema,
  ReportsOverviewQuerySchema,
  ReportsOverviewSchema,
  TransactionReportSchema,
} from '@lcs/contracts';
import { z } from 'zod';

import { type JsonSchema, operation, VALIDATION } from './builders.js';

const REPORTS = 'Reports';
const EXPORTS = 'Report exports';
const DASHBOARDS = 'Dashboards';
const PDF_ERRORS = {
  '422':
    'VALIDATION_ERROR: filters, a record named in them that does not exist, or more rows than one PDF holds',
  '429': 'RATE_LIMITED (report print and export limit)',
} as const;

/** Phase 8 endpoints (spec section 7.3 "Reports" and "Jobs"; ADR 0010). */
export function reportsPaths(): Record<string, JsonSchema> {
  const anyReport = REPORT_PERMISSION_CODES;
  return {
    '/reports/overview': {
      get: operation({
        tag: REPORTS,
        summary: 'Overview cards and recent exports (each figure needs its report code)',
        permissions: anyReport,
        query: ReportsOverviewQuerySchema,
        response: ReportsOverviewSchema,
        errors: VALIDATION,
      }),
    },
    '/reports/options': {
      get: operation({
        tag: REPORTS,
        summary: 'Customers, employees, agents, expense types or orders to filter by (at most 50)',
        permissions: anyReport,
        query: ReportOptionsQuerySchema,
        response: z.array(ReportOptionSchema),
        errors: VALIDATION,
      }),
    },
    '/reports/order-dashboard': {
      get: operation({
        tag: REPORTS,
        summary: 'Incomplete or completed orders with status counts (REP 02)',
        description: 'Dates filter the order date (inclusive `from`, exclusive `to`).',
        permissions: ['reports.order-dashboard'],
        query: OrderDashboardQuerySchema,
        response: OrderDashboardSchema,
        errors: VALIDATION,
      }),
    },
    '/reports/customer-transactions': {
      get: operation({
        tag: REPORTS,
        summary: 'Customer transaction report: opening, grouped entries, closing balance',
        description:
          'Group and currency filters narrow the listed entries only; the balances and period totals ' +
          'are always the whole account (`filtered: true`).',
        permissions: ['reports.customer-transactions'],
        query: CustomerTransactionsQuerySchema,
        response: TransactionReportSchema,
        errors: VALIDATION,
      }),
    },
    '/reports/employee-transactions': {
      get: operation({
        tag: REPORTS,
        summary: 'Employee transaction report: opening, grouped entries, closing balance',
        permissions: ['reports.employee-transactions'],
        query: EmployeeTransactionsQuerySchema,
        response: TransactionReportSchema,
        errors: VALIDATION,
      }),
    },
    '/reports/operation-expenses': {
      get: operation({
        tag: REPORTS,
        summary: 'Operations of the period at their current amounts, with documents',
        permissions: ['reports.operation-expenses'],
        query: OperationExpensesQuerySchema,
        response: OperationExpenseReportSchema,
        errors: VALIDATION,
      }),
    },
    '/reports/expenses-by-order': {
      get: operation({
        tag: REPORTS,
        summary: 'Per order: everything charged to its customer in the period, by source',
        permissions: ['reports.expenses-by-order'],
        query: ExpensesByOrderQuerySchema,
        response: ExpensesByOrderReportSchema,
        errors: VALIDATION,
      }),
    },
    '/reports/expenses-by-order/{id}': {
      get: operation({
        tag: REPORTS,
        summary: "One order's expense lines (net per charge, operation or expense)",
        permissions: ['reports.expenses-by-order', 'reports.customer-operation'],
        withId: true,
        query: OrderExpenseLinesQuerySchema,
        response: OrderExpenseLinesSchema,
        errors: VALIDATION,
      }),
    },
    '/reports/customer-operation/{id}': {
      get: operation({
        tag: REPORTS,
        summary: 'The invoice-style customer operation report of one order (all dates)',
        permissions: ['reports.customer-operation'],
        withId: true,
        query: CustomerOperationQuerySchema,
        response: CustomerOperationReportSchema,
        errors: VALIDATION,
      }),
    },
    '/reports/print': {
      post: operation({
        tag: REPORTS,
        summary: 'A report as a PDF at once, for printing (application/pdf; audited)',
        description:
          'Same template and data as an export, marked "Print copy". The body names the report and ' +
          'its filters; the code of that report is required.',
        permissions: anyReport,
        mutation: true,
        query: ReportPrintQuerySchema,
        body: CreateReportExportRequestSchema,
        response: z.unknown(),
        errors: PDF_ERRORS,
      }),
    },
    '/reports/exports': {
      get: operation({
        tag: EXPORTS,
        summary: 'Exports of the reports the user may open, newest first',
        permissions: anyReport,
        query: ReportExportListQuerySchema,
        response: ReportExportSchema,
        page: true,
        errors: VALIDATION,
      }),
      post: operation({
        tag: EXPORTS,
        summary: 'Queue a PDF export (201), or return the identical export in progress (200)',
        permissions: anyReport,
        mutation: true,
        status: '201',
        body: CreateReportExportRequestSchema,
        response: ReportExportSchema,
        errors: PDF_ERRORS,
      }),
    },
    '/reports/exports/overview': {
      get: operation({
        tag: EXPORTS,
        summary: 'Ready, generating and failed counts for the Generated reports cards',
        permissions: anyReport,
        query: ReportExportListQuerySchema,
        response: ReportExportOverviewSchema,
        errors: VALIDATION,
      }),
    },
    '/reports/exports/{id}': {
      get: operation({
        tag: EXPORTS,
        summary: 'One export with its progress (404 when its report is not open to the user)',
        permissions: anyReport,
        withId: true,
        response: ReportExportSchema,
      }),
    },
    '/reports/exports/{id}/retry': {
      post: operation({
        tag: EXPORTS,
        summary: 'Queue a failed export again (its requester only)',
        permissions: anyReport,
        mutation: true,
        withId: true,
        response: ReportExportSchema,
        errors: { '409': 'CONFLICT (not failed, not the requester, identical export in progress)' },
      }),
    },
    '/reports/exports/{id}/content': {
      get: operation({
        tag: EXPORTS,
        summary: 'The PDF of a ready export (permission checked again; audited)',
        permissions: anyReport,
        withId: true,
        query: ReportExportContentQuerySchema,
        response: z.unknown(),
        errors: { '409': 'CONFLICT (not ready yet)' },
      }),
    },
    '/dashboards/operations': {
      get: operation({
        tag: DASHBOARDS,
        summary: 'Operations dashboard (panels need orders.view / operations.view)',
        permissions: ['dashboard.operations'],
        query: OperationsDashboardQuerySchema,
        response: OperationsDashboardSchema,
        errors: VALIDATION,
      }),
    },
    '/dashboards/finance': {
      get: operation({
        tag: DASHBOARDS,
        summary:
          'Finance dashboard (panels need finance.view / invoices.view / exchange-rates.view)',
        permissions: ['dashboard.finance'],
        query: FinanceDashboardQuerySchema,
        response: FinanceDashboardSchema,
        errors: VALIDATION,
      }),
    },
    '/dashboards/admin': {
      get: operation({
        tag: DASHBOARDS,
        summary: 'Admin dashboard (panels need users.view / departments.view / audit.view)',
        permissions: ['dashboard.admin'],
        query: AdminDashboardQuerySchema,
        response: AdminDashboardSchema,
        errors: VALIDATION,
      }),
    },
  };
}
