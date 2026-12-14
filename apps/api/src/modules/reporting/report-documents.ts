import {
  type CreateReportExportCommand,
  CURRENCY_LABELS,
  type CustomerOperationParameters,
  type ExpensesByOrderParameters,
  OPERATION_TYPE_LABELS,
  ORDER_STATUS_LABELS,
  ORDER_STATUSES,
  type OrderDashboardParameters,
  type OrderDashboardRow,
  type OperationExpensesParameters,
  PAYMENT_METHOD_LABELS,
  REPORT_PDF_MAX_ROWS,
  REPORT_TYPE_LABELS,
  SHIPMENT_TYPE_LABELS,
  TRANSACTION_GROUP_LABELS,
  type TransactionGroup,
  type TransactionReport,
} from '@lcs/contracts';

import { errors } from '../../lib/errors.js';
import type { DbClient } from '../../lib/prisma.js';
import { shipmentSummary } from './order-facts.js';
import {
  formatAmount,
  formatDay,
  formatMoney,
  formatPeriod,
  formatQuantity,
  formatRate,
  formatSignedUsd,
  formatUsd,
} from './report-format.js';
import type { ReportBlock, ReportPdfCompany, ReportTableRow } from './report-pdf.js';
import { REPORT_FALLBACK_BRAND } from './report-pdf.js';
import {
  expensesByOrder,
  operationExpenses,
  orderDashboard,
  orderExpenseLines,
  transactionReport,
} from './report-queries.js';

/** A report request too large for one PDF (REP 05): the user narrows the filters. */
export class TooManyRowsError extends Error {
  constructor(readonly rows: number) {
    super(
      `The report has ${String(rows)} rows; one PDF holds at most ${String(REPORT_PDF_MAX_ROWS)}. Narrow the filters or the date range.`,
    );
    this.name = 'TooManyRowsError';
  }
}

/** What a request is about, in words: the export title and the filter line. */
export interface RequestDescription {
  /** Export title: "Customer transactions - EthioAgri Imports PLC (CUS-00124)". */
  readonly title: string;
  /** The heading printed on the PDF. */
  readonly heading: string;
  readonly subtitle: string | null;
  readonly filters: readonly (readonly [string, string])[];
  readonly filterSummary: string;
}

/** The report drawn as blocks, ready for the template. */
export interface BuiltReport extends RequestDescription {
  readonly blocks: readonly ReportBlock[];
  readonly landscape: boolean;
  readonly rows: number;
}

export async function companyForReports(db: DbClient): Promise<ReportPdfCompany> {
  const profile = await db.companyProfile.findFirst();
  return {
    name: profile?.name ?? REPORT_FALLBACK_BRAND,
    address: profile?.address ?? null,
    telephone: profile?.telephone ?? null,
    email: profile?.email ?? null,
    tin: profile?.tin ?? null,
  };
}

const REPORT_HEADINGS: Readonly<Record<CreateReportExportCommand['reportType'], string>> = {
  ORDER_DASHBOARD: 'Order dashboard',
  CUSTOMER_TRANSACTIONS: 'Customer transaction report',
  EMPLOYEE_TRANSACTIONS: 'Employee transaction report',
  OPERATION_EXPENSES: 'Operation expense report',
  EXPENSES_BY_ORDER: 'Expenses by order',
  CUSTOMER_OPERATION: 'Customer operation & expense report',
};

// ---------------------------------------------------------------------------
// Descriptions (also validate that the referenced records exist)
// ---------------------------------------------------------------------------

async function customerName(db: DbClient, id: string, field = 'customerId'): Promise<string> {
  const row = await db.customer.findUnique({
    where: { id },
    select: { companyName: true, code: true },
  });
  if (!row) throw errors.validation({ [field]: 'The customer does not exist' });
  return `${row.companyName} (${row.code})`;
}

async function agentName(db: DbClient, id: string): Promise<string> {
  const row = await db.agent.findUnique({ where: { id }, select: { name: true } });
  if (!row) throw errors.validation({ agentId: 'The agent does not exist' });
  return row.name;
}

async function orderNumber(db: DbClient, id: string): Promise<string> {
  const row = await db.order.findUnique({ where: { id }, select: { orderNumber: true } });
  if (!row) throw errors.validation({ orderId: 'The order does not exist' });
  return row.orderNumber;
}

export async function describeRequest(
  db: DbClient,
  request: CreateReportExportCommand,
): Promise<RequestDescription> {
  const filters: [string, string][] = [];
  let subtitle: string | null = null;
  let titleSuffix = '';
  switch (request.reportType) {
    case 'ORDER_DASHBOARD':
    case 'EXPENSES_BY_ORDER': {
      const p: OrderDashboardParameters | ExpensesByOrderParameters = request.parameters;
      filters.push([
        request.reportType === 'ORDER_DASHBOARD' ? 'Order date' : 'Transaction date',
        formatPeriod(p),
      ]);
      if (p.customerId) filters.push(['Customer', await customerName(db, p.customerId)]);
      if (p.agentId) filters.push(['Agent', await agentName(db, p.agentId)]);
      if (p.shipmentType) filters.push(['Shipment', SHIPMENT_TYPE_LABELS[p.shipmentType]]);
      if (p.search) filters.push(['B/L contains', p.search]);
      titleSuffix = formatPeriod(p);
      break;
    }
    case 'CUSTOMER_TRANSACTIONS': {
      const p = request.parameters;
      subtitle = await customerName(db, p.customerId);
      filters.push(['Period', formatPeriod(p)]);
      if (p.group.length > 0) {
        filters.push(['Type', p.group.map((group) => TRANSACTION_GROUP_LABELS[group]).join(', ')]);
      }
      if (p.currency) filters.push(['Currency', `${p.currency} (${CURRENCY_LABELS[p.currency]})`]);
      titleSuffix = subtitle;
      break;
    }
    case 'EMPLOYEE_TRANSACTIONS': {
      const p = request.parameters;
      const employee = await db.employee.findUnique({
        where: { id: p.employeeId },
        select: { fullName: true, code: true },
      });
      if (!employee) throw errors.validation({ employeeId: 'The employee does not exist' });
      subtitle = `${employee.fullName} (${employee.code})`;
      filters.push(['Period', formatPeriod(p)]);
      if (p.group.length > 0) {
        filters.push(['Type', p.group.map((group) => TRANSACTION_GROUP_LABELS[group]).join(', ')]);
      }
      if (p.currency) filters.push(['Currency', `${p.currency} (${CURRENCY_LABELS[p.currency]})`]);
      titleSuffix = subtitle;
      break;
    }
    case 'OPERATION_EXPENSES': {
      const p: OperationExpensesParameters = request.parameters;
      filters.push(['Operation date', formatPeriod(p)]);
      if (p.customerId) filters.push(['Customer', await customerName(db, p.customerId)]);
      if (p.orderId) filters.push(['Order', await orderNumber(db, p.orderId)]);
      if (p.operationType) filters.push(['Type', OPERATION_TYPE_LABELS[p.operationType]]);
      if (p.expenseTypeId) {
        const type = await db.expenseType.findUnique({
          where: { id: p.expenseTypeId },
          select: { name: true },
        });
        if (!type) throw errors.validation({ expenseTypeId: 'The expense type does not exist' });
        filters.push(['Expense type', type.name]);
      }
      if (p.search) filters.push(['File No. contains', p.search]);
      titleSuffix = formatPeriod(p);
      break;
    }
    case 'CUSTOMER_OPERATION': {
      const p: CustomerOperationParameters = request.parameters;
      const order = await db.order.findUnique({
        where: { id: p.orderId },
        select: { orderNumber: true, customer: { select: { companyName: true, code: true } } },
      });
      if (!order) throw errors.validation({ orderId: 'The order does not exist' });
      subtitle = `${order.orderNumber} · ${order.customer.companyName} (${order.customer.code})`;
      filters.push(['Order', order.orderNumber]);
      titleSuffix = order.orderNumber;
      break;
    }
  }
  const filterSummary = filters.map(([label, value]) => `${label}: ${value}`).join(' | ');
  return {
    title: `${REPORT_TYPE_LABELS[request.reportType]} - ${titleSuffix}`,
    heading: REPORT_HEADINGS[request.reportType],
    subtitle,
    filters,
    filterSummary,
  };
}

// ---------------------------------------------------------------------------
// Report bodies
// ---------------------------------------------------------------------------

function guard(rows: number): void {
  if (rows > REPORT_PDF_MAX_ROWS) throw new TooManyRowsError(rows);
}

export async function buildReport(
  db: DbClient,
  request: CreateReportExportCommand,
): Promise<BuiltReport> {
  const description = await describeRequest(db, request);
  switch (request.reportType) {
    case 'ORDER_DASHBOARD':
      return { ...description, ...(await orderDashboardBody(db, request.parameters)) };
    case 'CUSTOMER_TRANSACTIONS': {
      const report = await transactionReport(db, 'CUSTOMER', request.parameters, null);
      guard(report.transactionCount);
      return { ...description, ...transactionBody(report) };
    }
    case 'EMPLOYEE_TRANSACTIONS': {
      const report = await transactionReport(db, 'EMPLOYEE', request.parameters, null);
      guard(report.transactionCount);
      return { ...description, ...transactionBody(report) };
    }
    case 'OPERATION_EXPENSES':
      return { ...description, ...(await operationExpensesBody(db, request.parameters)) };
    case 'EXPENSES_BY_ORDER':
      return { ...description, ...(await expensesByOrderBody(db, request.parameters)) };
    case 'CUSTOMER_OPERATION':
      return { ...description, ...(await customerOperationBody(db, request.parameters)) };
  }
}

type Body = Pick<BuiltReport, 'blocks' | 'landscape' | 'rows'>;

const ORDER_COLUMNS = [
  { title: 'Order / B-L', share: 0.14 },
  { title: 'Customer', share: 0.17 },
  { title: 'Agent', share: 0.12 },
  { title: 'Shipment', share: 0.12 },
  { title: 'Planned', share: 0.08, align: 'right' },
  { title: 'Waybilled', share: 0.08, align: 'right' },
  { title: 'Remaining', share: 0.08, align: 'right' },
  { title: 'Status', share: 0.11 },
  { title: 'Order date', share: 0.1 },
] as const;

function orderRow(row: OrderDashboardRow): ReportTableRow {
  return {
    cells: [
      row.orderNumber,
      row.customer.name,
      row.agent.name,
      shipmentSummary(row.progress),
      formatQuantity(row.progress.planned),
      formatQuantity(row.progress.waybilled),
      formatQuantity(row.progress.remaining),
      ORDER_STATUS_LABELS[row.status],
      formatDay(row.orderDate),
    ],
  };
}

async function orderDashboardBody(
  db: DbClient,
  parameters: OrderDashboardParameters,
): Promise<Body> {
  const [incomplete, completed] = await Promise.all([
    orderDashboard(db, parameters, 'INCOMPLETE', null),
    orderDashboard(db, parameters, 'COMPLETED', null),
  ]);
  const totals = incomplete.totals;
  guard(totals.total);
  return {
    landscape: true,
    rows: totals.total,
    blocks: [
      {
        kind: 'cards',
        items: [
          ['Total orders', String(totals.total)],
          ['Incomplete', String(totals.incomplete)],
          ['Completed', String(totals.completed)],
          ['Completion rate', `${totals.completionRate}%`],
        ],
      },
      {
        kind: 'table',
        columns: [
          { title: 'Status', share: 0.8 },
          { title: 'Orders', share: 0.2, align: 'right' },
        ],
        rows: [
          ...ORDER_STATUSES.map((status) => ({
            cells: [ORDER_STATUS_LABELS[status], String(totals.byStatus[status])],
          })),
          { cells: ['Total', String(totals.total)], style: 'total' as const },
        ],
      },
      { kind: 'heading', text: `Incomplete orders (${String(totals.incomplete)})` },
      {
        kind: 'table',
        columns: ORDER_COLUMNS,
        rows: incomplete.rows.items.map(orderRow),
        empty: 'No incomplete orders match these filters.',
      },
      { kind: 'heading', text: `Completed orders (${String(totals.completed)})` },
      {
        kind: 'table',
        columns: ORDER_COLUMNS,
        rows: completed.rows.items.map(orderRow),
        empty: 'No completed orders match these filters.',
      },
      {
        kind: 'note',
        text: 'Incomplete orders are Pending, Processing, Goods in Freezone and Partially Shipped; Completed orders have every planned container or the whole bulk quantity on committed waybills. Planned, waybilled and remaining count containers for container orders and the order unit for bulk orders.',
      },
    ],
  };
}

const TRANSACTION_COLUMNS = [
  { title: 'Date', share: 0.09 },
  { title: 'Reference', share: 0.09 },
  { title: 'Order', share: 0.11 },
  { title: 'Description', share: 0.29 },
  { title: 'Original amount', share: 0.12, align: 'right' },
  { title: 'Rate snapshot', share: 0.08, align: 'right' },
  { title: 'USD effect', share: 0.12, align: 'right' },
  { title: 'Method', share: 0.1 },
] as const;

function transactionBody(report: TransactionReport): Body {
  const isCustomer = report.account.accountType === 'CUSTOMER';
  const periodTotal = (group: TransactionGroup) =>
    report.periodTotals.find((total) => total.group === group)?.totalUsd ?? '0';
  const cards: [string, string][] = [
    ['Opening balance', formatUsd(report.openingBalanceUsd)],
    ['Deposits', formatSignedUsd(periodTotal('DEPOSITS'))],
  ];
  if (isCustomer)
    cards.push(['Invoice payments', formatSignedUsd(periodTotal('INVOICE_PAYMENTS'))]);
  cards.push(
    ['Order-related expenses', formatSignedUsd(periodTotal('ORDER_RELATED'))],
    ['Other expenses', formatSignedUsd(periodTotal('OTHER_EXPENSES'))],
    ['Closing balance', formatUsd(report.closingBalanceUsd)],
  );

  const equation = [
    formatAmount(report.openingBalanceUsd),
    ...report.periodTotals.map((total) => {
      const text = formatAmount(total.totalUsd);
      return text.startsWith('-') ? `- ${text.slice(1)}` : `+ ${text}`;
    }),
  ].join(' ');

  const rows: ReportTableRow[] = [];
  const byId = new Map(report.rows.items.map((row) => [row.id, row]));
  for (const group of report.groups) {
    rows.push({
      cells: [
        `${TRANSACTION_GROUP_LABELS[group.group]} (${String(group.count)})`,
        '',
        '',
        '',
        '',
        '',
        formatSignedUsd(group.totalUsd),
        '',
      ],
      style: 'group',
    });
    const entries = report.rows.items.filter((row) => row.group === group.group);
    const pushEntry = (id: string) => {
      const row = byId.get(id);
      if (!row) return;
      rows.push({
        cells: [
          formatDay(row.transactionDate),
          row.reversed ? `${row.number} (reversed)` : row.number,
          row.order?.orderNumber ?? '-',
          row.description,
          formatMoney(row.currency, row.amount),
          formatRate(row.currency, row.unitsPerUsd),
          formatSignedUsd(row.signedUsd),
          row.paymentMethod ? PAYMENT_METHOD_LABELS[row.paymentMethod] : '-',
        ],
      });
    };
    if (group.group === 'ORDER_RELATED' && group.orders.length > 0) {
      for (const order of group.orders) {
        for (const entry of entries.filter((row) => row.order?.id === order.order.id)) {
          pushEntry(entry.id);
        }
        rows.push({
          cells: [
            `Subtotal - ${order.order.orderNumber}`,
            '',
            '',
            '',
            '',
            '',
            formatSignedUsd(order.totalUsd),
            '',
          ],
          style: 'subtotal',
        });
      }
    } else {
      for (const entry of entries) pushEntry(entry.id);
    }
    rows.push({
      cells: [
        `Subtotal - ${TRANSACTION_GROUP_LABELS[group.group]}`,
        '',
        '',
        '',
        '',
        '',
        formatSignedUsd(group.totalUsd),
        '',
      ],
      style: 'subtotal',
    });
  }

  const blocks: ReportBlock[] = [
    { kind: 'cards', items: cards },
    report.filtered
      ? {
          kind: 'note',
          tone: 'warning',
          text: `Filtered view: the listed entries are limited by type or currency, so their totals do not add up to the balances. Opening and closing balances are the whole account's. Reconciliation of the whole period: ${equation} = ${formatAmount(report.closingBalanceUsd)}.`,
        }
      : {
          kind: 'note',
          tone: report.reconciled ? 'success' : 'warning',
          text: `Reconciliation: ${equation} = ${formatAmount(report.closingBalanceUsd)}  ${report.reconciled ? '(Reconciled)' : '(Not reconciled: contact the system administrator)'}`,
        },
    {
      kind: 'table',
      columns: TRANSACTION_COLUMNS,
      rows,
      empty: 'No transactions in this period.',
    },
  ];
  const orderGroup = report.groups.find((group) => group.group === 'ORDER_RELATED');
  if (orderGroup && orderGroup.orders.length > 0) {
    blocks.push(
      { kind: 'heading', text: 'Totals by order' },
      {
        kind: 'table',
        columns: [
          { title: 'Order', share: 0.5 },
          { title: 'Entries', share: 0.2, align: 'right' },
          { title: 'Net (USD)', share: 0.3, align: 'right' },
        ],
        rows: [
          ...orderGroup.orders.map((order) => ({
            cells: [order.order.orderNumber, String(order.count), formatSignedUsd(order.totalUsd)],
          })),
          {
            cells: [
              'Total (all orders)',
              String(orderGroup.count),
              formatSignedUsd(orderGroup.totalUsd),
            ],
            style: 'total' as const,
          },
        ],
      },
    );
  }
  blocks.push({
    kind: 'note',
    text: `${String(report.transactionCount)} transactions. Amounts in their original currency with the exchange-rate snapshot locked at posting; USD effect is positive for credits and negative for debits. A reversal is listed in the group of the entry it reverses.`,
  });
  return { landscape: true, rows: report.transactionCount, blocks };
}

async function operationExpensesBody(
  db: DbClient,
  parameters: OperationExpensesParameters,
): Promise<Body> {
  const report = await operationExpenses(db, parameters, null);
  guard(report.totals.operations);
  return {
    landscape: true,
    rows: report.totals.operations,
    blocks: [
      {
        kind: 'cards',
        items: [
          ['Total operation expenses', formatUsd(report.totals.totalUsd)],
          ['Orders with expenses', String(report.totals.orders)],
          ['Operations', String(report.totals.operations)],
          ['Invoice attachments', String(report.totals.invoiceAttachments)],
        ],
      },
      {
        kind: 'table',
        columns: [
          { title: 'Date', share: 0.08 },
          { title: 'Order / B-L', share: 0.11 },
          { title: 'File No.', share: 0.09 },
          { title: 'Type', share: 0.1 },
          { title: 'Customer', share: 0.13 },
          { title: 'Responsible employee', share: 0.11 },
          { title: 'Expense type', share: 0.11 },
          { title: 'Original (DJF)', share: 0.1, align: 'right' },
          { title: 'USD amount', share: 0.09, align: 'right' },
          { title: 'Invoice', share: 0.08 },
        ],
        rows: [
          ...report.rows.items.map((row) => ({
            cells: [
              formatDay(row.operationDate),
              row.order.orderNumber,
              row.fileNumber,
              OPERATION_TYPE_LABELS[row.operationType],
              row.customer.name,
              row.employee.name,
              row.expenseType.name,
              formatAmount(row.amountDjf),
              formatUsd(row.amountUsd),
              row.invoiceAttachment ? 'Attached' : 'Missing',
            ],
          })),
          ...(report.rows.items.length > 0
            ? [
                {
                  cells: [
                    'Total',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    formatUsd(report.totals.totalUsd),
                    '',
                  ],
                  style: 'total' as const,
                },
              ]
            : []),
        ],
        empty: 'No operations match these filters.',
      },
      {
        kind: 'note',
        text: "Amounts are the operations' current versions (corrections included), converted from DJF with the rate snapshot of the operation date.",
      },
    ],
  };
}

async function expensesByOrderBody(
  db: DbClient,
  parameters: ExpensesByOrderParameters,
): Promise<Body> {
  const report = await expensesByOrder(db, parameters, null);
  guard(report.totals.orders);
  return {
    landscape: true,
    rows: report.totals.orders,
    blocks: [
      {
        kind: 'cards',
        items: [
          ['Filtered expense total', formatUsd(report.totals.totalUsd)],
          ['Orders', String(report.totals.orders)],
          ['Operations', String(report.totals.operations)],
          ['Average per order', formatUsd(report.totals.averagePerOrderUsd)],
        ],
      },
      {
        kind: 'table',
        columns: [
          { title: 'Order / B-L', share: 0.13 },
          { title: 'Customer', share: 0.17 },
          { title: 'Order date', share: 0.09 },
          { title: 'Shipment', share: 0.11 },
          { title: 'Operations', share: 0.07, align: 'right' },
          { title: 'Order charges', share: 0.11, align: 'right' },
          { title: 'Operations (USD)', share: 0.11, align: 'right' },
          { title: 'Other', share: 0.1, align: 'right' },
          { title: 'Total USD', share: 0.11, align: 'right' },
        ],
        rows: [
          ...report.rows.items.map((row) => ({
            cells: [
              row.order.orderNumber,
              row.customer.name,
              formatDay(row.order.orderDate),
              shipmentSummary(row.progress),
              String(row.operations),
              formatUsd(row.orderChargesUsd),
              formatUsd(row.operationsUsd),
              formatUsd(row.otherUsd),
              formatUsd(row.totalUsd),
            ],
          })),
          ...(report.rows.items.length > 0
            ? [
                {
                  cells: [
                    'Total',
                    '',
                    '',
                    '',
                    String(report.totals.operations),
                    '',
                    '',
                    '',
                    formatUsd(report.totals.totalUsd),
                  ],
                  style: 'total' as const,
                },
              ]
            : []),
        ],
        empty: 'No order expenses in this period.',
      },
      {
        kind: 'note',
        text: "An order's expenses are everything debited to its customer for it in the period: File Cost and Service Charge, operations with their corrections, and order-related customer expenses, net of reversals.",
      },
    ],
  };
}

async function customerOperationBody(
  db: DbClient,
  parameters: CustomerOperationParameters,
): Promise<Body> {
  const report = await orderExpenseLines(db, parameters.orderId, {});
  guard(report.lines.length);
  const { sections } = parameters;
  const blocks: ReportBlock[] = [];
  if (sections.orderDetails) {
    blocks.push({
      kind: 'boxes',
      boxes: [
        {
          title: 'Bill To',
          rows: [
            ['Customer:', report.customer.name],
            ['Customer No.:', report.customer.code],
            ['Contact:', report.customer.contactName],
          ],
        },
        {
          title: 'Order details',
          rows: [
            ['Order No.:', report.order.orderNumber],
            ['Order date:', formatDay(report.order.orderDate)],
            ['Shipment:', shipmentSummary(report.order.progress)],
            ['Status:', ORDER_STATUS_LABELS[report.order.status]],
            ['Agent:', report.order.agent],
            ['Goods:', report.order.goodsDescription],
          ],
        },
      ],
    });
  }
  if (sections.operationExpenses) {
    blocks.push(
      { kind: 'heading', text: 'Operation expenses' },
      {
        kind: 'table',
        columns: [
          { title: 'Reference', share: 0.17 },
          { title: 'Description', share: 0.33 },
          { title: 'Expense type', share: 0.2 },
          { title: 'Date', share: 0.13 },
          { title: 'Amount (USD)', share: 0.17, align: 'right' },
        ],
        rows: [
          ...report.lines.map((line) => ({
            cells: [
              line.reference,
              line.description,
              line.expenseType ?? '-',
              formatDay(line.date),
              formatAmount(line.amountUsd),
            ],
          })),
          {
            cells: ['Total associated expenses', '', '', '', formatUsd(report.totalUsd)],
            style: 'total' as const,
          },
        ],
        empty: 'No expenses are recorded for this order.',
      },
    );
  }
  if (sections.attachmentReferences) {
    const documents = report.lines.flatMap((line) =>
      line.documents.map((document) => ({
        cells: [line.reference, document.category, document.fileName],
      })),
    );
    blocks.push(
      { kind: 'heading', text: `Attachment references (${String(documents.length)})` },
      {
        kind: 'table',
        columns: [
          { title: 'Reference', share: 0.2 },
          { title: 'Document', share: 0.3 },
          { title: 'File name', share: 0.5 },
        ],
        rows: documents,
        empty: 'No documents are attached to these expenses.',
      },
    );
  }
  blocks.push({
    kind: 'note',
    text: "Generated from committed records: order charges, operations (with corrections) and order-related customer expenses, net of reversals. The total equals the order's total in Expenses by order over all dates. Internal report; not a tax invoice.",
  });
  return { landscape: false, rows: report.lines.length, blocks };
}
