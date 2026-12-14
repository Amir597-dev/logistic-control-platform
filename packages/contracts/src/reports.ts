import { z } from 'zod';

import { PaginationQuerySchema } from './common.js';
import { commaSeparatedFilter, CurrencySchema, DateOnlySchema, SearchSchema } from './fields.js';
import { LedgerEntryKindSchema, PaymentMethodSchema } from './finance.js';
import { OperationTypeSchema } from './operations.js';
import {
  BulkQuantityUnitSchema,
  ORDER_STATUSES,
  type OrderStatus,
  OrderStatusSchema,
  ShipmentTypeSchema,
} from './orders.js';
import type { PermissionCode } from './permissions.js';

/**
 * Reports contracts (Phase 8; client "Report" menu; spec REP 01-05, FIN 05,
 * FIN 10). Rules confirmed for this phase are recorded in ADR 0010:
 *
 *  - every figure is read from committed records: orders and their status
 *    machine, operations, waybill lines and the ledger (ADR 0009); nothing
 *    is stored for reporting except generated PDF files;
 *  - an order's expenses are every amount debited to the order's customer for
 *    that order: order charges, operations (with corrections) and manual
 *    order-related customer expenses, net of reversals;
 *  - transaction reports keep the whole account's opening and closing
 *    balance; type and currency filters only narrow the listed entries;
 *  - PDF exports are jobs (RPT-000001) rendered in the background and kept
 *    in private storage; access is one permission code per report.
 *
 * Date ranges follow the API convention: `from` inclusive, `to` exclusive.
 */

// ---------------------------------------------------------------------------
// Report types and their permissions
// ---------------------------------------------------------------------------

export const REPORT_TYPES = [
  'ORDER_DASHBOARD',
  'CUSTOMER_TRANSACTIONS',
  'EMPLOYEE_TRANSACTIONS',
  'OPERATION_EXPENSES',
  'EXPENSES_BY_ORDER',
  'CUSTOMER_OPERATION',
] as const;
export type ReportType = (typeof REPORT_TYPES)[number];
export const ReportTypeSchema = z.enum(REPORT_TYPES);

export const REPORT_TYPE_LABELS: Readonly<Record<ReportType, string>> = {
  ORDER_DASHBOARD: 'Order dashboard',
  CUSTOMER_TRANSACTIONS: 'Customer transactions',
  EMPLOYEE_TRANSACTIONS: 'Employee transactions',
  OPERATION_EXPENSES: 'Operation expenses',
  EXPENSES_BY_ORDER: 'Expenses by order',
  CUSTOMER_OPERATION: 'Customer operation report',
};

/** The one permission that opens, prints and exports each report (ADR 0010). */
export const REPORT_PERMISSIONS: Readonly<Record<ReportType, PermissionCode>> = {
  ORDER_DASHBOARD: 'reports.order-dashboard',
  CUSTOMER_TRANSACTIONS: 'reports.customer-transactions',
  EMPLOYEE_TRANSACTIONS: 'reports.employee-transactions',
  OPERATION_EXPENSES: 'reports.operation-expenses',
  EXPENSES_BY_ORDER: 'reports.expenses-by-order',
  CUSTOMER_OPERATION: 'reports.customer-operation',
};

export const REPORT_PERMISSION_CODES: readonly PermissionCode[] = REPORT_TYPES.map(
  (type) => REPORT_PERMISSIONS[type],
);

/** Report types a set of permissions opens, in catalogue order. */
export function permittedReportTypes(permissions: Iterable<string>): ReportType[] {
  const held = new Set(permissions);
  return REPORT_TYPES.filter((type) => held.has(REPORT_PERMISSIONS[type]));
}

/** API and screen path segment of each report. */
export const REPORT_SLUGS: Readonly<Record<ReportType, string>> = {
  ORDER_DASHBOARD: 'order-dashboard',
  CUSTOMER_TRANSACTIONS: 'customer-transactions',
  EMPLOYEE_TRANSACTIONS: 'employee-transactions',
  OPERATION_EXPENSES: 'operation-expenses',
  EXPENSES_BY_ORDER: 'expenses-by-order',
  CUSTOMER_OPERATION: 'customer-operation',
};

/** Orders that are not Completed are incomplete (REP 02: the API's own status definitions). */
export const INCOMPLETE_ORDER_STATUSES: readonly OrderStatus[] = ORDER_STATUSES.filter(
  (status) => status !== 'COMPLETED',
);

export const ORDER_CLASSIFICATIONS = ['INCOMPLETE', 'COMPLETED'] as const;
export type OrderClassification = (typeof ORDER_CLASSIFICATIONS)[number];
export const OrderClassificationSchema = z.enum(ORDER_CLASSIFICATIONS);

export function classifyOrderStatus(status: OrderStatus): OrderClassification {
  return status === 'COMPLETED' ? 'COMPLETED' : 'INCOMPLETE';
}

/** Rows a report may hold in one PDF (print or export); narrower filters are asked for beyond. */
export const REPORT_PDF_MAX_ROWS = 5000;

// ---------------------------------------------------------------------------
// Transaction report groups (client "Customer / Employee Transaction")
// ---------------------------------------------------------------------------

export const TRANSACTION_GROUPS = [
  'DEPOSITS',
  'INVOICE_PAYMENTS',
  'ORDER_RELATED',
  'OTHER_EXPENSES',
] as const;
export type TransactionGroup = (typeof TRANSACTION_GROUPS)[number];
export const TransactionGroupSchema = z.enum(TRANSACTION_GROUPS);

export const TRANSACTION_GROUP_LABELS: Readonly<Record<TransactionGroup, string>> = {
  DEPOSITS: 'Deposits',
  INVOICE_PAYMENTS: 'Invoice payments',
  ORDER_RELATED: 'Order-related expenses',
  OTHER_EXPENSES: 'Other expenses',
};

/** Employees receive no invoice payments. */
export const EMPLOYEE_TRANSACTION_GROUPS: readonly TransactionGroup[] = [
  'DEPOSITS',
  'ORDER_RELATED',
  'OTHER_EXPENSES',
];

/**
 * The report group of a ledger entry. A reversal is classified by the entry
 * it reverses (`reversedKind`), so it nets out inside that group.
 */
export function transactionGroupOf(entry: {
  readonly kind: z.infer<typeof LedgerEntryKindSchema>;
  readonly expenseScope: 'ORDER' | 'OTHER' | null;
  readonly reversedKind?: z.infer<typeof LedgerEntryKindSchema> | null;
}): TransactionGroup {
  const kind = entry.kind === 'REVERSAL' ? (entry.reversedKind ?? 'REVERSAL') : entry.kind;
  switch (kind) {
    case 'DEPOSIT':
      return 'DEPOSITS';
    case 'INVOICE_PAYMENT':
      return 'INVOICE_PAYMENTS';
    case 'ORDER_CHARGE':
    case 'OPERATION_EXPENSE':
    case 'OPERATION_ADJUSTMENT':
      return 'ORDER_RELATED';
    case 'EXPENSE':
      return entry.expenseScope === 'ORDER' ? 'ORDER_RELATED' : 'OTHER_EXPENSES';
    case 'REVERSAL':
      // A reversal always references an entry; this only guards malformed input.
      return 'OTHER_EXPENSES';
  }
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

const RANGE_ERROR = { error: 'The end date must be after the start date', path: ['to'] };
const rangeOk = (query: { from?: string | undefined; to?: string | undefined }) =>
  !query.from || !query.to || query.from < query.to;

/** Inclusive `from`, exclusive `to`; both optional (no limit). */
const dateRange = {
  from: DateOnlySchema.optional(),
  to: DateOnlySchema.optional(),
};

const orderDashboardFilters = {
  ...dateRange,
  customerId: z.uuid().optional(),
  agentId: z.uuid().optional(),
  shipmentType: ShipmentTypeSchema.optional(),
  /** Bill of Lading / order number contains. */
  search: SearchSchema,
};

/** Order dashboard filters (dates are order dates); the PDF lists both classifications. */
export const OrderDashboardParametersSchema = z
  .strictObject(orderDashboardFilters)
  .refine(rangeOk, RANGE_ERROR);
export type OrderDashboardParameters = z.infer<typeof OrderDashboardParametersSchema>;

export const OrderDashboardQuerySchema = PaginationQuerySchema.extend({
  ...orderDashboardFilters,
  classification: OrderClassificationSchema.default('INCOMPLETE'),
})
  .strict()
  .refine(rangeOk, RANGE_ERROR);
export type OrderDashboardQuery = z.infer<typeof OrderDashboardQuerySchema>;

/**
 * Transaction groups as a comma-separated query value or, in an export
 * request (and in the stored export parameters), as a JSON array.
 */
const groupFilter = () =>
  z.preprocess(
    (value) => (Array.isArray(value) ? value.join(',') : value),
    commaSeparatedFilter(TransactionGroupSchema, TRANSACTION_GROUPS.length),
  );

const customerTransactionFilters = {
  customerId: z.uuid('Select a customer'),
  ...dateRange,
  group: groupFilter(),
  currency: CurrencySchema.optional(),
};

export const CustomerTransactionsParametersSchema = z
  .strictObject(customerTransactionFilters)
  .refine(rangeOk, RANGE_ERROR);
export type CustomerTransactionsParameters = z.infer<typeof CustomerTransactionsParametersSchema>;

export const CustomerTransactionsQuerySchema = PaginationQuerySchema.extend(
  customerTransactionFilters,
)
  .strict()
  .refine(rangeOk, RANGE_ERROR);
export type CustomerTransactionsQuery = z.infer<typeof CustomerTransactionsQuerySchema>;

const employeeTransactionFilters = {
  employeeId: z.uuid('Select an employee'),
  ...dateRange,
  group: groupFilter().refine(
    (groups) => !groups.includes('INVOICE_PAYMENTS'),
    'Employees receive no invoice payments',
  ),
  currency: CurrencySchema.optional(),
};

export const EmployeeTransactionsParametersSchema = z
  .strictObject(employeeTransactionFilters)
  .refine(rangeOk, RANGE_ERROR);
export type EmployeeTransactionsParameters = z.infer<typeof EmployeeTransactionsParametersSchema>;

export const EmployeeTransactionsQuerySchema = PaginationQuerySchema.extend(
  employeeTransactionFilters,
)
  .strict()
  .refine(rangeOk, RANGE_ERROR);
export type EmployeeTransactionsQuery = z.infer<typeof EmployeeTransactionsQuerySchema>;

const operationExpenseFilters = {
  ...dateRange,
  customerId: z.uuid().optional(),
  orderId: z.uuid().optional(),
  operationType: OperationTypeSchema.optional(),
  expenseTypeId: z.uuid().optional(),
  /** File Number contains. */
  search: SearchSchema,
};

/** Operation expense report filters (dates are operation dates). */
export const OperationExpensesParametersSchema = z
  .strictObject(operationExpenseFilters)
  .refine(rangeOk, RANGE_ERROR);
export type OperationExpensesParameters = z.infer<typeof OperationExpensesParametersSchema>;

export const OperationExpensesQuerySchema = PaginationQuerySchema.extend(operationExpenseFilters)
  .strict()
  .refine(rangeOk, RANGE_ERROR);
export type OperationExpensesQuery = z.infer<typeof OperationExpensesQuerySchema>;

const expensesByOrderFilters = {
  ...dateRange,
  customerId: z.uuid().optional(),
  agentId: z.uuid().optional(),
  shipmentType: ShipmentTypeSchema.optional(),
  /** Bill of Lading / order number contains. */
  search: SearchSchema,
};

/** Expenses by order filters (dates are transaction dates of the order's entries). */
export const ExpensesByOrderParametersSchema = z
  .strictObject(expensesByOrderFilters)
  .refine(rangeOk, RANGE_ERROR);
export type ExpensesByOrderParameters = z.infer<typeof ExpensesByOrderParametersSchema>;

export const ExpensesByOrderQuerySchema = PaginationQuerySchema.extend(expensesByOrderFilters)
  .strict()
  .refine(rangeOk, RANGE_ERROR);
export type ExpensesByOrderQuery = z.infer<typeof ExpensesByOrderQuerySchema>;

/** One order's expense lines, optionally limited to a period (the Expenses by order panel). */
export const OrderExpenseLinesQuerySchema = z.strictObject(dateRange).refine(rangeOk, RANGE_ERROR);
export type OrderExpenseLinesQuery = z.infer<typeof OrderExpenseLinesQuerySchema>;

/** Sections of the invoice-style customer operation report the user chose to include. */
export const CustomerOperationSectionsSchema = z.strictObject({
  orderDetails: z.boolean().default(true),
  operationExpenses: z.boolean().default(true),
  attachmentReferences: z.boolean().default(true),
});
export type CustomerOperationSections = z.infer<typeof CustomerOperationSectionsSchema>;

export const CustomerOperationParametersSchema = z.strictObject({
  orderId: z.uuid('Select an order'),
  sections: CustomerOperationSectionsSchema.default({
    orderDetails: true,
    operationExpenses: true,
    attachmentReferences: true,
  }),
});
export type CustomerOperationParameters = z.infer<typeof CustomerOperationParametersSchema>;

const booleanFlag = z
  .enum(['true', 'false'])
  .default('true')
  .transform((value) => value === 'true');

/** Query form of the sections (print and preview links). */
export const CustomerOperationQuerySchema = z.strictObject({
  orderDetails: booleanFlag,
  operationExpenses: booleanFlag,
  attachmentReferences: booleanFlag,
});
export type CustomerOperationQuery = z.infer<typeof CustomerOperationQuerySchema>;

export const ReportsOverviewQuerySchema = z.strictObject(dateRange).refine(rangeOk, RANGE_ERROR);
export type ReportsOverviewQuery = z.infer<typeof ReportsOverviewQuerySchema>;

/** Print: the report as a PDF rendered at once (opened inline for the browser's print). */
export const ReportPrintQuerySchema = z.strictObject({
  disposition: z.enum(['inline', 'attachment']).default('inline'),
});

// ---------------------------------------------------------------------------
// Export jobs (Generated reports)
// ---------------------------------------------------------------------------

export const REPORT_EXPORT_STATUSES = ['QUEUED', 'RUNNING', 'READY', 'FAILED'] as const;
export type ReportExportStatus = (typeof REPORT_EXPORT_STATUSES)[number];
export const ReportExportStatusSchema = z.enum(REPORT_EXPORT_STATUSES);

export const REPORT_EXPORT_STATUS_LABELS: Readonly<Record<ReportExportStatus, string>> = {
  QUEUED: 'Queued',
  RUNNING: 'Generating',
  READY: 'Ready',
  FAILED: 'Failed',
};

/** A new export: the report type and its filters (no paging). */
export const CreateReportExportRequestSchema = z.discriminatedUnion('reportType', [
  z.strictObject({
    reportType: z.literal('ORDER_DASHBOARD'),
    parameters: OrderDashboardParametersSchema,
  }),
  z.strictObject({
    reportType: z.literal('CUSTOMER_TRANSACTIONS'),
    parameters: CustomerTransactionsParametersSchema,
  }),
  z.strictObject({
    reportType: z.literal('EMPLOYEE_TRANSACTIONS'),
    parameters: EmployeeTransactionsParametersSchema,
  }),
  z.strictObject({
    reportType: z.literal('OPERATION_EXPENSES'),
    parameters: OperationExpensesParametersSchema,
  }),
  z.strictObject({
    reportType: z.literal('EXPENSES_BY_ORDER'),
    parameters: ExpensesByOrderParametersSchema,
  }),
  z.strictObject({
    reportType: z.literal('CUSTOMER_OPERATION'),
    parameters: CustomerOperationParametersSchema,
  }),
]);
export type CreateReportExportRequest = z.input<typeof CreateReportExportRequestSchema>;
export type CreateReportExportCommand = z.output<typeof CreateReportExportRequestSchema>;

export const REPORT_EXPORT_SORT_FIELDS = ['requestedAt', 'number'] as const;

export const ReportExportListQuerySchema = PaginationQuerySchema.extend({
  search: SearchSchema,
  reportType: commaSeparatedFilter(ReportTypeSchema, REPORT_TYPES.length),
  status: commaSeparatedFilter(ReportExportStatusSchema, REPORT_EXPORT_STATUSES.length),
  /** Requested in this period (days in Africa/Addis_Ababa). */
  ...dateRange,
  createdBy: z.enum(['me', 'all']).default('all'),
})
  .strict()
  .refine(rangeOk, RANGE_ERROR);
export type ReportExportListQuery = z.infer<typeof ReportExportListQuerySchema>;

export const ReportExportContentQuerySchema = z.strictObject({
  disposition: z.enum(['inline', 'attachment']).default('attachment'),
});

const userRef = z.object({ id: z.uuid(), displayName: z.string() });

export const REPORT_EXPORT_STAGES = ['QUEUED', 'QUERYING', 'RENDERING', 'READY', 'FAILED'] as const;
export type ReportExportStage = (typeof REPORT_EXPORT_STAGES)[number];

export const ReportExportSchema = z.object({
  id: z.uuid(),
  /** RPT-000001. */
  number: z.string(),
  reportType: ReportTypeSchema,
  title: z.string(),
  /** "Customer: EthioAgri Imports PLC | 1–12 Dec 2026". */
  filterSummary: z.string(),
  parameters: z.record(z.string(), z.unknown()),
  status: ReportExportStatusSchema,
  stage: z.enum(REPORT_EXPORT_STAGES),
  /** 0-100. */
  progress: z.number().int().min(0).max(100),
  /** Rows written to the PDF so far and in all (null until the query has run). */
  processedRows: z.number().int().nullable(),
  totalRows: z.number().int().nullable(),
  attempts: z.number().int(),
  failureMessage: z.string().nullable(),
  requestedBy: userRef,
  requestedAt: z.iso.datetime(),
  startedAt: z.iso.datetime().nullable(),
  queryCompletedAt: z.iso.datetime().nullable(),
  completedAt: z.iso.datetime().nullable(),
  failedAt: z.iso.datetime().nullable(),
  /** The moment the report's data was read (one consistent snapshot). */
  dataSnapshotAt: z.iso.datetime().nullable(),
  fileName: z.string().nullable(),
  sizeBytes: z.number().int().nullable(),
  templateVersion: z.string(),
  /** True when the export was the identical request already in progress (no new job). */
  reused: z.boolean().optional(),
});
export type ReportExport = z.infer<typeof ReportExportSchema>;

export const ReportExportOverviewSchema = z.object({
  ready: z.number().int(),
  generating: z.number().int(),
  failed: z.number().int(),
  /** Exports requested in the period of the list filter. */
  inPeriod: z.number().int(),
});
export type ReportExportOverview = z.infer<typeof ReportExportOverviewSchema>;

// ---------------------------------------------------------------------------
// Report responses
// ---------------------------------------------------------------------------

const PeriodSchema = z.object({
  from: DateOnlySchema.nullable(),
  /** Exclusive. */
  to: DateOnlySchema.nullable(),
});

const rowsPage = <T extends z.ZodType>(item: T) =>
  z.object({
    items: z.array(item),
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
  });

const partyRef = z.object({ id: z.uuid(), code: z.string(), name: z.string() });
const orderRef = z.object({ id: z.uuid(), orderNumber: z.string() });

const StatusCountsSchema = z.object(
  Object.fromEntries(ORDER_STATUSES.map((status) => [status, z.number().int()])) as Record<
    OrderStatus,
    z.ZodNumber
  >,
);

export const OrderClassificationTotalsSchema = z.object({
  total: z.number().int(),
  incomplete: z.number().int(),
  completed: z.number().int(),
  /** Completed share in percent, one decimal ("22.6"); "0.0" without orders. */
  completionRate: z.string(),
  byStatus: StatusCountsSchema,
});
export type OrderClassificationTotals = z.infer<typeof OrderClassificationTotalsSchema>;

/** Planned, waybilled and remaining: containers for container orders, the order's unit for bulk. */
export const OrderProgressSchema = z.object({
  shipmentType: ShipmentTypeSchema,
  planned20ft: z.number().int().nullable(),
  planned40ft: z.number().int().nullable(),
  bulkUnit: BulkQuantityUnitSchema.nullable(),
  planned: z.string(),
  waybilled: z.string(),
  remaining: z.string(),
});
export type OrderProgress = z.infer<typeof OrderProgressSchema>;

export const OrderDashboardRowSchema = z.object({
  id: z.uuid(),
  orderNumber: z.string(),
  orderDate: DateOnlySchema,
  status: OrderStatusSchema,
  customer: partyRef,
  agent: z.object({ id: z.uuid(), name: z.string() }),
  progress: OrderProgressSchema,
  operations: z.number().int(),
  lastActivityAt: z.iso.datetime(),
});
export type OrderDashboardRow = z.infer<typeof OrderDashboardRowSchema>;

export const OrderDashboardSchema = z.object({
  totals: OrderClassificationTotalsSchema,
  classification: OrderClassificationSchema,
  rows: rowsPage(OrderDashboardRowSchema),
});
export type OrderDashboard = z.infer<typeof OrderDashboardSchema>;

export const TransactionReportRowSchema = z.object({
  id: z.uuid(),
  /** FTX-000001. */
  number: z.string(),
  transactionDate: DateOnlySchema,
  group: TransactionGroupSchema,
  kind: LedgerEntryKindSchema,
  order: orderRef.nullable(),
  description: z.string(),
  currency: CurrencySchema,
  amount: z.string(),
  unitsPerUsd: z.string(),
  /** Balance effect in USD: positive for a credit, negative for a debit. */
  signedUsd: z.string(),
  paymentMethod: PaymentMethodSchema.nullable(),
  /** This entry was reversed by a later one. */
  reversed: z.boolean(),
});
export type TransactionReportRow = z.infer<typeof TransactionReportRowSchema>;

export const TransactionGroupTotalSchema = z.object({
  group: TransactionGroupSchema,
  count: z.number().int(),
  /** Signed USD (deposits positive, expenses negative). */
  totalUsd: z.string(),
  /** Order-related entries per order (other groups: empty). */
  orders: z.array(
    z.object({
      order: orderRef,
      count: z.number().int(),
      totalUsd: z.string(),
    }),
  ),
});
export type TransactionGroupTotal = z.infer<typeof TransactionGroupTotalSchema>;

export const TransactionReportAccountSchema = z.object({
  accountType: z.enum(['CUSTOMER', 'EMPLOYEE']),
  id: z.uuid(),
  code: z.string(),
  /** Company name of a customer, full name of an employee. */
  name: z.string(),
  /** Contact name of a customer; department of an employee. */
  detail: z.string().nullable(),
  archived: z.boolean(),
});
export type TransactionReportAccount = z.infer<typeof TransactionReportAccountSchema>;

export const TransactionReportSchema = z.object({
  account: TransactionReportAccountSchema,
  period: PeriodSchema,
  /** Type or currency filters narrow the entries; the balances stay the whole account's. */
  filtered: z.boolean(),
  openingBalanceUsd: z.string(),
  closingBalanceUsd: z.string(),
  /** Whole-period totals per group (unfiltered), signed: these reconcile the balances. */
  periodTotals: z.array(z.object({ group: TransactionGroupSchema, totalUsd: z.string() })),
  /** opening + Σ periodTotals = closing, checked at cent precision. */
  reconciled: z.boolean(),
  /** Totals of the listed (filtered) entries. */
  groups: z.array(TransactionGroupTotalSchema),
  transactionCount: z.number().int(),
  rows: rowsPage(TransactionReportRowSchema),
});
export type TransactionReport = z.infer<typeof TransactionReportSchema>;

export const OperationExpenseRowSchema = z.object({
  operationId: z.uuid(),
  fileNumber: z.string(),
  operationDate: DateOnlySchema,
  operationType: OperationTypeSchema,
  order: orderRef,
  customer: partyRef,
  employee: partyRef,
  expenseType: z.object({ id: z.uuid(), name: z.string() }),
  amountDjf: z.string(),
  unitsPerUsd: z.string(),
  amountUsd: z.string(),
  /** Operation version: 1 as posted, plus one per correction. */
  version: z.number().int(),
  invoiceAttachment: z.boolean(),
  documents: z.number().int(),
});
export type OperationExpenseRow = z.infer<typeof OperationExpenseRowSchema>;

export const OperationExpenseReportSchema = z.object({
  period: PeriodSchema,
  totals: z.object({
    totalUsd: z.string(),
    orders: z.number().int(),
    operations: z.number().int(),
    invoiceAttachments: z.number().int(),
  }),
  rows: rowsPage(OperationExpenseRowSchema),
});
export type OperationExpenseReport = z.infer<typeof OperationExpenseReportSchema>;

export const ExpensesByOrderRowSchema = z.object({
  order: orderRef.extend({ orderDate: DateOnlySchema, status: OrderStatusSchema }),
  customer: partyRef,
  progress: OrderProgressSchema,
  operations: z.number().int(),
  /** File Cost and Service Charge. */
  orderChargesUsd: z.string(),
  /** Operations with their corrections. */
  operationsUsd: z.string(),
  /** Manual order-related customer expenses. */
  otherUsd: z.string(),
  totalUsd: z.string(),
});
export type ExpensesByOrderRow = z.infer<typeof ExpensesByOrderRowSchema>;

export const ExpensesByOrderReportSchema = z.object({
  period: PeriodSchema,
  totals: z.object({
    totalUsd: z.string(),
    orders: z.number().int(),
    operations: z.number().int(),
    averagePerOrderUsd: z.string(),
  }),
  rows: rowsPage(ExpensesByOrderRowSchema),
});
export type ExpensesByOrderReport = z.infer<typeof ExpensesByOrderReportSchema>;

export const ORDER_EXPENSE_SOURCES = ['ORDER_CHARGE', 'OPERATION', 'EXPENSE'] as const;
export type OrderExpenseSource = (typeof ORDER_EXPENSE_SOURCES)[number];

export const ORDER_EXPENSE_SOURCE_LABELS: Readonly<Record<OrderExpenseSource, string>> = {
  ORDER_CHARGE: 'Order charge',
  OPERATION: 'Operation',
  EXPENSE: 'Order expense',
};

export const OrderExpenseLineSchema = z.object({
  source: z.enum(ORDER_EXPENSE_SOURCES),
  /** File Number, or FTX- number of a manual expense, or the charge name. */
  reference: z.string(),
  /** Operation id or ledger entry id, for links. */
  referenceId: z.uuid().nullable(),
  description: z.string(),
  expenseType: z.string().nullable(),
  date: DateOnlySchema,
  /** Net USD charged to the customer (reversals and corrections included). */
  amountUsd: z.string(),
  documents: z.array(z.object({ category: z.string(), fileName: z.string() })),
  /** Operations: their PDF Invoice Attachment; manual expenses: their PDF invoice. */
  invoiceAttached: z.boolean(),
});
export type OrderExpenseLine = z.infer<typeof OrderExpenseLineSchema>;

export const OrderExpenseLinesSchema = z.object({
  order: z.object({
    id: z.uuid(),
    orderNumber: z.string(),
    orderDate: DateOnlySchema,
    status: OrderStatusSchema,
    goodsDescription: z.string(),
    agent: z.string(),
    progress: OrderProgressSchema,
    operations: z.number().int(),
  }),
  customer: partyRef.extend({ contactName: z.string() }),
  period: PeriodSchema,
  lines: z.array(OrderExpenseLineSchema),
  totalUsd: z.string(),
  attachments: z.number().int(),
});
export type OrderExpenseLines = z.infer<typeof OrderExpenseLinesSchema>;

export const ReportCompanySchema = z.object({
  name: z.string(),
  address: z.string().nullable(),
  telephone: z.string().nullable(),
  email: z.string().nullable(),
  tin: z.string().nullable(),
});

/** The invoice-style customer operation report of one order (client "Operation Expense"). */
export const CustomerOperationReportSchema = OrderExpenseLinesSchema.extend({
  company: ReportCompanySchema,
  sections: CustomerOperationSectionsSchema,
  generatedAt: z.iso.datetime(),
  templateVersion: z.string(),
});
export type CustomerOperationReport = z.infer<typeof CustomerOperationReportSchema>;

export const ReportsOverviewSchema = z.object({
  period: PeriodSchema,
  /** Orders dated in the period; null without reports.order-dashboard. */
  orders: OrderClassificationTotalsSchema.nullable(),
  /** Net debits of customers in the period; null without reports.customer-transactions. */
  customerExpensesUsd: z.string().nullable(),
  /** Net debits of employees in the period; null without reports.employee-transactions. */
  employeeExpensesUsd: z.string().nullable(),
  recentExports: z.array(ReportExportSchema),
});
export type ReportsOverview = z.infer<typeof ReportsOverviewSchema>;

/** Report PDF template version printed on every page and shown on the export. */
export const REPORT_TEMPLATE_VERSION = 'v1.0';

// ---------------------------------------------------------------------------
// Filter pickers
// ---------------------------------------------------------------------------

export const REPORT_OPTION_KINDS = [
  'customers',
  'employees',
  'agents',
  'expense-types',
  'orders',
] as const;
export type ReportOptionKind = (typeof REPORT_OPTION_KINDS)[number];

/** Up to 50 records to filter a report by (archived ones included: reports cover history). */
export const ReportOptionsQuerySchema = z.strictObject({
  kind: z.enum(REPORT_OPTION_KINDS),
  search: SearchSchema,
  /** Orders of one customer. */
  customerId: z.uuid().optional(),
});
export type ReportOptionsQuery = z.infer<typeof ReportOptionsQuerySchema>;

export const ReportOptionSchema = z.object({
  id: z.uuid(),
  /** CUS-00001, EMP-00001, the order number… */
  code: z.string(),
  label: z.string(),
  detail: z.string().nullable(),
  archived: z.boolean(),
});
export type ReportOption = z.infer<typeof ReportOptionSchema>;
