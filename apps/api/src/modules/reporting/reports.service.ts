import {
  type CreateReportExportCommand,
  type CustomerOperationReport,
  type CustomerOperationSections,
  type CustomerTransactionsQuery,
  type EmployeeTransactionsQuery,
  type ExpensesByOrderQuery,
  type ExpensesByOrderReport,
  type OperationExpenseReport,
  type OperationExpensesQuery,
  type OrderDashboard,
  type OrderDashboardQuery,
  type OrderExpenseLines,
  type OrderExpenseLinesQuery,
  REPORT_PERMISSIONS,
  REPORT_TEMPLATE_VERSION,
  type ReportOption,
  type ReportOptionsQuery,
  type ReportsOverview,
  type ReportsOverviewQuery,
  type TransactionReport,
} from '@lcs/contracts';

import type { CommandContext } from '../../http/auth-context.js';
import type { Clock } from '../../lib/clock.js';
import { errors } from '../../lib/errors.js';
import { archiveStatusWhere, containsText } from '../../lib/persistence.js';
import { Prisma, type PrismaClient } from '../../lib/prisma.js';
import type { AuditService } from '../audit/index.js';
import { classificationTotals } from './order-facts.js';
import { buildReport, companyForReports, TooManyRowsError } from './report-documents.js';
import { exportFileName } from './report-worker.js';
import type { ReportExportService } from './report-exports.service.js';
import { renderReportPdf } from './report-pdf.js';
import {
  expensesByOrder,
  expensesInPeriod,
  operationExpenses,
  orderDashboard,
  orderExpenseLines,
  orderFilterSql,
  transactionReport,
} from './report-queries.js';

interface ReportServiceDeps {
  readonly prisma: PrismaClient;
  readonly audit: AuditService;
  readonly clock: Clock;
  readonly exports: ReportExportService;
}

export interface ReportPdf {
  readonly content: Buffer;
  readonly fileName: string;
}

const OPTION_LIMIT = 50;

function windowOf(query: { readonly page: number; readonly pageSize: number }) {
  return { page: query.page, pageSize: query.pageSize };
}

/**
 * The reports of the client's "Report" menu (spec REP 01-04; ADR 0010):
 * on-screen data with totals for the same filters, prints rendered at once
 * with the controlled template, and the overview. Exports go through
 * ReportExportService.
 */
export class ReportService {
  constructor(private readonly deps: ReportServiceDeps) {}

  async overview(query: ReportsOverviewQuery, context: CommandContext): Promise<ReportsOverview> {
    const { prisma, exports } = this.deps;
    const has = (code: (typeof REPORT_PERMISSIONS)[keyof typeof REPORT_PERMISSIONS]) =>
      context.permissions.has(code);
    const [orders, customerExpenses, employeeExpenses, recentExports] = await Promise.all([
      has(REPORT_PERMISSIONS.ORDER_DASHBOARD)
        ? classificationTotals(prisma, orderFilterSql(query))
        : Promise.resolve(null),
      has(REPORT_PERMISSIONS.CUSTOMER_TRANSACTIONS)
        ? expensesInPeriod(prisma, 'CUSTOMER', query)
        : Promise.resolve(null),
      has(REPORT_PERMISSIONS.EMPLOYEE_TRANSACTIONS)
        ? expensesInPeriod(prisma, 'EMPLOYEE', query)
        : Promise.resolve(null),
      exports.recent(context, 5),
    ]);
    return {
      period: { from: query.from ?? null, to: query.to ?? null },
      orders,
      customerExpensesUsd: customerExpenses,
      employeeExpensesUsd: employeeExpenses,
      recentExports,
    };
  }

  orderDashboard(query: OrderDashboardQuery): Promise<OrderDashboard> {
    const { classification, page, pageSize, ...filters } = query;
    return orderDashboard(this.deps.prisma, filters, classification, { page, pageSize });
  }

  customerTransactions(query: CustomerTransactionsQuery): Promise<TransactionReport> {
    const { page, pageSize, ...parameters } = query;
    return transactionReport(this.deps.prisma, 'CUSTOMER', parameters, { page, pageSize });
  }

  employeeTransactions(query: EmployeeTransactionsQuery): Promise<TransactionReport> {
    const { page, pageSize, ...parameters } = query;
    return transactionReport(this.deps.prisma, 'EMPLOYEE', parameters, { page, pageSize });
  }

  operationExpenses(query: OperationExpensesQuery): Promise<OperationExpenseReport> {
    const { page, pageSize, ...filters } = query;
    return operationExpenses(this.deps.prisma, filters, windowOf({ page, pageSize }));
  }

  expensesByOrder(query: ExpensesByOrderQuery): Promise<ExpensesByOrderReport> {
    const { page, pageSize, ...filters } = query;
    return expensesByOrder(this.deps.prisma, filters, windowOf({ page, pageSize }));
  }

  orderExpenseLines(orderId: string, query: OrderExpenseLinesQuery): Promise<OrderExpenseLines> {
    return orderExpenseLines(this.deps.prisma, orderId, query);
  }

  /** The invoice-style report of one order as the screen previews it (all dates). */
  async customerOperation(
    orderId: string,
    sections: CustomerOperationSections,
  ): Promise<CustomerOperationReport> {
    const [lines, company] = await Promise.all([
      orderExpenseLines(this.deps.prisma, orderId, {}),
      companyForReports(this.deps.prisma),
    ]);
    return {
      ...lines,
      company,
      sections,
      generatedAt: this.deps.clock.now().toISOString(),
      templateVersion: REPORT_TEMPLATE_VERSION,
    };
  }

  /**
   * A report as a PDF at once, for the browser's print dialog (template
   * "Print"): the same template and data as an export, marked "Print copy";
   * too large a report asks for narrower filters (REP 05). Audited.
   */
  async print(request: CreateReportExportCommand, context: CommandContext): Promise<ReportPdf> {
    const { prisma, clock, audit } = this.deps;
    if (!context.permissions.has(REPORT_PERMISSIONS[request.reportType])) throw errors.forbidden();
    const snapshotAt = clock.now();
    let built: Awaited<ReturnType<typeof buildReport>>;
    let company: Awaited<ReturnType<typeof companyForReports>>;
    try {
      ({ built, company } = await prisma.$transaction(
        async (tx) => ({
          built: await buildReport(tx, request),
          company: await companyForReports(tx),
        }),
        {
          isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
          timeout: 60_000,
          maxWait: 10_000,
        },
      ));
    } catch (error) {
      if (error instanceof TooManyRowsError) throw errors.validation({ report: error.message });
      throw error;
    }
    const content = await renderReportPdf({
      title: built.heading,
      subtitle: built.subtitle,
      company,
      reference: 'Print copy',
      generatedAt: clock.now(),
      snapshotAt,
      filters: built.filters,
      blocks: built.blocks,
      landscape: built.landscape,
    });
    await audit.record({
      action: 'report.printed',
      entityType: 'report',
      entityId: null,
      actor: context.actor,
      request: context.request,
      metadata: { reportType: request.reportType, filters: built.filterSummary, rows: built.rows },
    });
    return { content, fileName: exportFileName(request.reportType, 'print') };
  }

  /** Records to filter reports by; archived records are included and marked. */
  async options(query: ReportOptionsQuery): Promise<ReportOption[]> {
    const { prisma } = this.deps;
    const search = query.search;
    switch (query.kind) {
      case 'customers': {
        const rows = await prisma.customer.findMany({
          where: search
            ? {
                OR: [
                  { companyName: containsText(search) },
                  { customerName: containsText(search) },
                  { code: containsText(search) },
                ],
              }
            : archiveStatusWhere('all'),
          select: { id: true, code: true, companyName: true, customerName: true, archivedAt: true },
          orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { companyName: 'asc' }],
          take: OPTION_LIMIT,
        });
        return rows.map((row) => ({
          id: row.id,
          code: row.code,
          label: row.companyName,
          detail: row.customerName,
          archived: row.archivedAt !== null,
        }));
      }
      case 'employees': {
        const rows = await prisma.employee.findMany({
          where: search
            ? { OR: [{ fullName: containsText(search) }, { code: containsText(search) }] }
            : {},
          select: {
            id: true,
            code: true,
            fullName: true,
            archivedAt: true,
            department: { select: { name: true } },
          },
          orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { fullName: 'asc' }],
          take: OPTION_LIMIT,
        });
        return rows.map((row) => ({
          id: row.id,
          code: row.code,
          label: row.fullName,
          detail: row.department.name,
          archived: row.archivedAt !== null,
        }));
      }
      case 'agents': {
        const rows = await prisma.agent.findMany({
          where: search
            ? { OR: [{ name: containsText(search) }, { code: containsText(search) }] }
            : {},
          select: { id: true, code: true, name: true, archivedAt: true },
          orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { name: 'asc' }],
          take: OPTION_LIMIT,
        });
        return rows.map((row) => ({
          id: row.id,
          code: row.code,
          label: row.name,
          detail: null,
          archived: row.archivedAt !== null,
        }));
      }
      case 'expense-types': {
        const rows = await prisma.expenseType.findMany({
          where: search
            ? { OR: [{ name: containsText(search) }, { code: containsText(search) }] }
            : {},
          select: { id: true, code: true, name: true, archivedAt: true },
          orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { name: 'asc' }],
          take: OPTION_LIMIT,
        });
        return rows.map((row) => ({
          id: row.id,
          code: row.code,
          label: row.name,
          detail: null,
          archived: row.archivedAt !== null,
        }));
      }
      case 'orders': {
        const rows = await prisma.order.findMany({
          where: {
            ...(query.customerId ? { customerId: query.customerId } : {}),
            ...(search ? { orderNumber: containsText(search) } : {}),
          },
          select: {
            id: true,
            orderNumber: true,
            orderDate: true,
            customer: { select: { companyName: true } },
          },
          orderBy: [{ orderDate: 'desc' }, { orderNumber: 'asc' }],
          take: OPTION_LIMIT,
        });
        return rows.map((row) => ({
          id: row.id,
          code: row.orderNumber,
          label: row.orderNumber,
          detail: row.customer.companyName,
          archived: false,
        }));
      }
    }
  }
}
