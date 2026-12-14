import {
  type CustomerTransactionsParameters,
  type EmployeeTransactionsParameters,
  type ExpensesByOrderParameters,
  type ExpensesByOrderReport,
  type ExpensesByOrderRow,
  type LedgerEntryKind,
  type OperationExpenseReport,
  type OperationExpenseRow,
  type OperationExpensesParameters,
  type OrderChargeKind,
  type OrderClassification,
  type OrderDashboard,
  type OrderDashboardParameters,
  type OrderDashboardRow,
  type OrderExpenseLine,
  type OrderExpenseLines,
  type OperationType,
  ORDER_CHARGE_LABELS,
  DOCUMENT_CATEGORY_LABELS,
  OPERATION_TYPE_LABELS,
  type PaymentMethod,
  type TransactionGroup,
  type TransactionGroupTotal,
  type TransactionReport,
  type TransactionReportAccount,
  type TransactionReportRow,
  TRANSACTION_GROUPS,
  transactionGroupOf,
  type Currency,
  type BulkQuantityUnit,
  type ShipmentType,
  type OrderStatus,
} from '@lcs/contracts';

import { dateOnlyFromDb } from '../../lib/dates.js';
import { errors } from '../../lib/errors.js';
import { type DbClient, Prisma } from '../../lib/prisma.js';
import { classificationTotals, loadOrderFacts, type OrderFact, progressOf } from './order-facts.js';
import {
  CHARGED_USD,
  containsSql,
  dateRangeSql,
  EFFECTIVE_KIND,
  equalsSql,
  money,
  ORDER_EXPENSE_KINDS,
  plainDecimal,
  SIGNED_USD,
} from './report-sql.js';

/** One page of rows, or every row (`null`: PDFs). */
export type RowWindow = { readonly page: number; readonly pageSize: number } | null;

function windowOf(window: RowWindow): { limit: number | null; offset: number } {
  return window === null
    ? { limit: null, offset: 0 }
    : { limit: window.pageSize, offset: (window.page - 1) * window.pageSize };
}

function pageOf<T>(items: T[], total: number, window: RowWindow) {
  return {
    items,
    page: window?.page ?? 1,
    pageSize: window?.pageSize ?? Math.max(total, 1),
    total,
  };
}

function period(range: { readonly from?: string | undefined; readonly to?: string | undefined }) {
  return { from: range.from ?? null, to: range.to ?? null };
}

const ZERO = new Prisma.Decimal(0);

// ---------------------------------------------------------------------------
// Order dashboard
// ---------------------------------------------------------------------------

/** Filters of the order dashboard and the Expenses by order report on the orders table (alias o). */
export function orderFilterSql(filters: {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly customerId?: string | undefined;
  readonly agentId?: string | undefined;
  readonly shipmentType?: ShipmentType | undefined;
  readonly search?: string | undefined;
}): Prisma.Sql {
  return Prisma.sql`${dateRangeSql(Prisma.sql`o."order_date"`, filters)}
    ${equalsSql(Prisma.sql`o."customer_id"`, filters.customerId, 'uuid')}
    ${equalsSql(Prisma.sql`o."agent_id"`, filters.agentId, 'uuid')}
    ${filters.shipmentType ? Prisma.sql`AND o."shipment_type" = ${filters.shipmentType}::"shipment_type"` : Prisma.empty}
    ${containsSql(Prisma.sql`o."order_number"`, filters.search)}`;
}

export function classificationSql(classification: OrderClassification): Prisma.Sql {
  return classification === 'COMPLETED'
    ? Prisma.sql`AND o."status" = 'COMPLETED'`
    : Prisma.sql`AND o."status" <> 'COMPLETED'`;
}

/** Newest orders first (the templates), the Bill of Lading breaking ties. */
const ORDER_LIST_ORDER = Prisma.sql`o."order_date" DESC, o."order_number" ASC`;

export function toDashboardRow(fact: OrderFact): OrderDashboardRow {
  return {
    id: fact.id,
    orderNumber: fact.orderNumber,
    orderDate: dateOnlyFromDb(fact.orderDate),
    status: fact.status,
    customer: fact.customer,
    agent: fact.agent,
    progress: fact.progress,
    operations: fact.operations,
    lastActivityAt: fact.lastActivityAt.toISOString(),
  };
}

export async function orderDashboard(
  db: DbClient,
  filters: OrderDashboardParameters,
  classification: OrderClassification,
  window: RowWindow,
): Promise<OrderDashboard> {
  const where = orderFilterSql(filters);
  const { limit, offset } = windowOf(window);
  const [totals, facts] = await Promise.all([
    classificationTotals(db, where),
    loadOrderFacts(db, {
      where: Prisma.sql`${where} ${classificationSql(classification)}`,
      orderBy: ORDER_LIST_ORDER,
      limit,
      offset,
    }),
  ]);
  return {
    totals,
    classification,
    rows: pageOf(facts.rows.map(toDashboardRow), facts.total, window),
  };
}

// ---------------------------------------------------------------------------
// Customer and employee transaction reports
// ---------------------------------------------------------------------------

interface LedgerRow {
  id: string;
  number: string;
  sequence: number;
  transaction_date: Date;
  kind: LedgerEntryKind;
  direction: 'CREDIT' | 'DEBIT';
  currency: Currency;
  amount: Prisma.Decimal;
  units_per_usd: Prisma.Decimal;
  amount_usd: Prisma.Decimal;
  payment_method: PaymentMethod | null;
  expense_scope: 'ORDER' | 'OTHER' | null;
  remarks: string | null;
  order_id: string | null;
  order_number: string | null;
  reversed_kind: LedgerEntryKind | null;
  reversed_number: string | null;
  expense_type: string | null;
  file_number: string | null;
  charge_kind: OrderChargeKind | null;
  charge_quantity: Prisma.Decimal | null;
  reversed: boolean;
  payment_number: string | null;
  invoice_number: string | null;
}

type AccountType = 'CUSTOMER' | 'EMPLOYEE';

function accountColumn(accountType: AccountType): Prisma.Sql {
  return accountType === 'CUSTOMER' ? Prisma.sql`lt."customer_id"` : Prisma.sql`lt."employee_id"`;
}

/** What an entry was, in the words of the client's reports. */
export function describeEntry(row: {
  readonly kind: LedgerEntryKind;
  readonly reversed_kind: LedgerEntryKind | null;
  readonly reversed_number: string | null;
  readonly remarks: string | null;
  readonly expense_type: string | null;
  readonly file_number: string | null;
  readonly charge_kind: OrderChargeKind | null;
  readonly charge_quantity: Prisma.Decimal | null;
  readonly payment_number: string | null;
  readonly invoice_number: string | null;
}): string {
  const kind = row.kind === 'REVERSAL' ? row.reversed_kind : row.kind;
  let text: string;
  switch (kind) {
    case 'DEPOSIT':
      text = row.remarks ? `Deposit: ${row.remarks}` : 'Deposit';
      break;
    case 'INVOICE_PAYMENT':
      text =
        row.payment_number && row.invoice_number
          ? `Payment ${row.payment_number} for ${row.invoice_number}`
          : 'Invoice payment';
      break;
    case 'ORDER_CHARGE':
      text = row.charge_kind
        ? chargeDescription(row.charge_kind, row.charge_quantity)
        : 'Order charge';
      break;
    case 'OPERATION_EXPENSE':
      text = [row.file_number, row.expense_type].filter(Boolean).join(' · ') || 'Operation';
      break;
    case 'OPERATION_ADJUSTMENT':
      text = `Correction of ${[row.file_number, row.expense_type].filter(Boolean).join(' · ')}`;
      break;
    case 'EXPENSE':
      text = [row.expense_type, row.remarks].filter(Boolean).join(': ') || 'Expense';
      break;
    default:
      text = 'Entry';
  }
  return row.kind === 'REVERSAL'
    ? `Reversal of ${row.reversed_number ?? 'an entry'}: ${text}`
    : text;
}

export function chargeDescription(
  kind: OrderChargeKind,
  quantity: Prisma.Decimal | string | null,
): string {
  const name = ORDER_CHARGE_LABELS[kind].name;
  if (kind === 'FILE_COST' || quantity === null) return name;
  const amount = plainDecimal(quantity);
  return kind === 'SERVICE_CHARGE_BULK_TON' ? `${name} (${amount} t)` : `${name} x ${amount}`;
}

const GROUP_ORDER: Readonly<Record<TransactionGroup, number>> = {
  DEPOSITS: 0,
  INVOICE_PAYMENTS: 1,
  ORDER_RELATED: 2,
  OTHER_EXPENSES: 3,
};

async function accountOf(
  db: DbClient,
  accountType: AccountType,
  id: string,
): Promise<TransactionReportAccount> {
  if (accountType === 'CUSTOMER') {
    const customer = await db.customer.findUnique({
      where: { id },
      select: { id: true, code: true, companyName: true, customerName: true, archivedAt: true },
    });
    if (!customer) throw errors.validation({ customerId: 'The customer does not exist' });
    return {
      accountType,
      id: customer.id,
      code: customer.code,
      name: customer.companyName,
      detail: customer.customerName,
      archived: customer.archivedAt !== null,
    };
  }
  const employee = await db.employee.findUnique({
    where: { id },
    select: {
      id: true,
      code: true,
      fullName: true,
      archivedAt: true,
      department: { select: { name: true } },
    },
  });
  if (!employee) throw errors.validation({ employeeId: 'The employee does not exist' });
  return {
    accountType,
    id: employee.id,
    code: employee.code,
    name: employee.fullName,
    detail: employee.department.name,
    archived: employee.archivedAt !== null,
  };
}

/**
 * Customer or employee transaction report (client "Customer / Employee
 * Transaction"; spec FIN 05, FIN 10; ADR 0010): the account's opening
 * balance before the period, its entries in the period by group (reversals
 * in the group of the entry they reverse, order-related entries per order)
 * and the closing balance. Group and currency filters narrow the listed
 * entries only; the balances and period totals are always the whole account.
 */
export async function transactionReport(
  db: DbClient,
  accountType: AccountType,
  parameters: CustomerTransactionsParameters | EmployeeTransactionsParameters,
  window: RowWindow,
): Promise<TransactionReport> {
  const accountId = 'customerId' in parameters ? parameters.customerId : parameters.employeeId;
  const account = await accountOf(db, accountType, accountId);
  const column = accountColumn(accountType);

  const [rows, opening, closing] = await Promise.all([
    db.$queryRaw<LedgerRow[]>`
      SELECT lt."id"::text AS "id", lt."number", lt."sequence", lt."transaction_date", lt."kind",
        lt."direction", lt."currency", lt."amount", lt."units_per_usd", lt."amount_usd",
        lt."payment_method", lt."expense_scope", lt."remarks",
        lt."order_id"::text AS "order_id", o."order_number",
        orig."kind" AS "reversed_kind", orig."number" AS "reversed_number",
        et."name" AS "expense_type", op."file_number",
        oc."kind" AS "charge_kind", oc."quantity" AS "charge_quantity",
        EXISTS (SELECT 1 FROM "ledger_transactions" r WHERE r."reverses_id" = lt."id") AS "reversed",
        pay."number" AS "payment_number", inv."number" AS "invoice_number"
      FROM "ledger_transactions" lt
      LEFT JOIN "ledger_transactions" orig ON orig."id" = lt."reverses_id"
      LEFT JOIN "orders" o ON o."id" = lt."order_id"
      LEFT JOIN "expense_types" et ON et."id" = lt."expense_type_id"
      LEFT JOIN "operations" op ON op."id" = lt."operation_id"
      LEFT JOIN "order_charges" oc ON oc."id" = lt."order_charge_id"
      LEFT JOIN "invoice_payments" pay ON pay."ledger_transaction_id" = COALESCE(lt."reverses_id", lt."id")
      LEFT JOIN "invoices" inv ON inv."id" = pay."invoice_id"
      WHERE ${column} = ${accountId}::uuid
        ${dateRangeSql(Prisma.sql`lt."transaction_date"`, parameters)}
      ORDER BY lt."transaction_date", lt."sequence"`,
    parameters.from
      ? sumSigned(
          db,
          column,
          accountId,
          Prisma.sql`AND lt."transaction_date" < ${parameters.from}::date`,
        )
      : Promise.resolve(ZERO),
    sumSigned(
      db,
      column,
      accountId,
      parameters.to ? Prisma.sql`AND lt."transaction_date" < ${parameters.to}::date` : Prisma.empty,
    ),
  ]);

  const classified = rows.map((row) => ({
    row,
    group: transactionGroupOf({
      kind: row.kind,
      expenseScope: row.expense_scope,
      reversedKind: row.reversed_kind,
    }),
    signed: row.direction === 'CREDIT' ? row.amount_usd : row.amount_usd.negated(),
  }));

  // Whole-period totals per group: these reconcile opening to closing.
  const periodTotals = new Map<TransactionGroup, Prisma.Decimal>();
  for (const entry of classified) {
    periodTotals.set(entry.group, (periodTotals.get(entry.group) ?? ZERO).plus(entry.signed));
  }
  const groupsShown: readonly TransactionGroup[] =
    accountType === 'CUSTOMER'
      ? TRANSACTION_GROUPS
      : TRANSACTION_GROUPS.filter((group) => group !== 'INVOICE_PAYMENTS');
  const periodSum = [...periodTotals.values()].reduce((sum, value) => sum.plus(value), ZERO);
  const expectedClosing = opening.plus(periodSum);
  const reconciled = cents(expectedClosing).equals(cents(closing));

  const filtered = parameters.group.length > 0 || parameters.currency !== undefined;
  const listed = classified
    .filter(
      (entry) =>
        (parameters.group.length === 0 || parameters.group.includes(entry.group)) &&
        (parameters.currency === undefined || entry.row.currency === parameters.currency),
    )
    .sort(
      (a, b) =>
        GROUP_ORDER[a.group] - GROUP_ORDER[b.group] ||
        (a.group === 'ORDER_RELATED'
          ? (a.row.order_number ?? '').localeCompare(b.row.order_number ?? '')
          : 0) ||
        a.row.transaction_date.getTime() - b.row.transaction_date.getTime() ||
        a.row.sequence - b.row.sequence,
    );

  const groups: TransactionGroupTotal[] = [];
  for (const group of groupsShown) {
    const entries = listed.filter((entry) => entry.group === group);
    if (entries.length === 0) continue;
    const perOrder = new Map<
      string,
      { orderNumber: string; count: number; total: Prisma.Decimal }
    >();
    if (group === 'ORDER_RELATED') {
      for (const entry of entries) {
        if (!entry.row.order_id) continue;
        const current = perOrder.get(entry.row.order_id) ?? {
          orderNumber: entry.row.order_number ?? '',
          count: 0,
          total: ZERO,
        };
        perOrder.set(entry.row.order_id, {
          ...current,
          count: current.count + 1,
          total: current.total.plus(entry.signed),
        });
      }
    }
    groups.push({
      group,
      count: entries.length,
      totalUsd: money(entries.reduce((sum, entry) => sum.plus(entry.signed), ZERO)),
      orders: [...perOrder.entries()]
        .map(([orderId, value]) => ({
          order: { id: orderId, orderNumber: value.orderNumber },
          count: value.count,
          totalUsd: money(value.total),
        }))
        .sort((a, b) => a.order.orderNumber.localeCompare(b.order.orderNumber)),
    });
  }

  const { limit, offset } = windowOf(window);
  const pageRows = limit === null ? listed : listed.slice(offset, offset + limit);
  return {
    account,
    period: period(parameters),
    filtered,
    openingBalanceUsd: money(opening),
    closingBalanceUsd: money(closing),
    periodTotals: groupsShown.map((group) => ({
      group,
      totalUsd: money(periodTotals.get(group) ?? ZERO),
    })),
    reconciled,
    groups,
    transactionCount: listed.length,
    rows: pageOf(
      pageRows.map(({ row, group, signed }) => toTransactionRow(row, group, signed)),
      listed.length,
      window,
    ),
  };
}

function cents(value: Prisma.Decimal): Prisma.Decimal {
  return value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

async function sumSigned(
  db: DbClient,
  column: Prisma.Sql,
  accountId: string,
  condition: Prisma.Sql,
): Promise<Prisma.Decimal> {
  const rows = await db.$queryRaw<{ total: Prisma.Decimal | null }[]>`
    SELECT SUM(${SIGNED_USD}) AS "total" FROM "ledger_transactions" lt
    WHERE ${column} = ${accountId}::uuid ${condition}`;
  return new Prisma.Decimal(rows[0]?.total ?? 0);
}

function toTransactionRow(
  row: LedgerRow,
  group: TransactionGroup,
  signed: Prisma.Decimal,
): TransactionReportRow {
  return {
    id: row.id,
    number: row.number,
    transactionDate: dateOnlyFromDb(row.transaction_date),
    group,
    kind: row.kind,
    order:
      row.order_id && row.order_number ? { id: row.order_id, orderNumber: row.order_number } : null,
    description: describeEntry(row),
    currency: row.currency,
    amount: money(row.amount),
    unitsPerUsd: new Prisma.Decimal(row.units_per_usd).toFixed(8),
    signedUsd: money(signed),
    paymentMethod: row.payment_method,
    reversed: row.reversed,
  };
}

// ---------------------------------------------------------------------------
// Operation expense report
// ---------------------------------------------------------------------------

interface OperationRow {
  operation_id: string;
  file_number: string;
  operation_date: Date;
  operation_type: OperationType;
  order_id: string;
  order_number: string;
  customer_id: string;
  customer_code: string;
  customer_name: string;
  employee_id: string;
  employee_code: string;
  employee_name: string;
  expense_type_id: string;
  expense_type: string;
  amount_djf: Prisma.Decimal;
  units_per_usd: Prisma.Decimal;
  amount_usd: Prisma.Decimal;
  version: number;
  documents: number;
  invoice_attachment: boolean;
  total: number;
}

function operationFilterSql(filters: OperationExpensesParameters): Prisma.Sql {
  return Prisma.sql`${dateRangeSql(Prisma.sql`op."operation_date"`, filters)}
    ${equalsSql(Prisma.sql`op."customer_id"`, filters.customerId, 'uuid')}
    ${equalsSql(Prisma.sql`op."order_id"`, filters.orderId, 'uuid')}
    ${equalsSql(Prisma.sql`op."expense_type_id"`, filters.expenseTypeId, 'uuid')}
    ${filters.operationType ? Prisma.sql`AND op."operation_type" = ${filters.operationType}::"operation_type"` : Prisma.empty}
    ${containsSql(Prisma.sql`op."file_number"`, filters.search)}`;
}

/**
 * Operation expense report (client "Operation Expense"): every operation
 * dated in the period with its current amount (corrections included), its
 * Paid-by employee and document package. Amounts are the operations' own;
 * the ledger holds the same values as entries and adjustments (ADR 0009).
 */
export async function operationExpenses(
  db: DbClient,
  filters: OperationExpensesParameters,
  window: RowWindow,
): Promise<OperationExpenseReport> {
  const where = operationFilterSql(filters);
  const { limit, offset } = windowOf(window);
  const pageSql = limit === null ? Prisma.empty : Prisma.sql`LIMIT ${limit} OFFSET ${offset}`;
  const [rows, totals] = await Promise.all([
    db.$queryRaw<OperationRow[]>`
      SELECT op."id"::text AS "operation_id", op."file_number", op."operation_date", op."operation_type",
        o."id"::text AS "order_id", o."order_number",
        c."id"::text AS "customer_id", c."code" AS "customer_code", c."company_name" AS "customer_name",
        e."id"::text AS "employee_id", e."code" AS "employee_code", e."full_name" AS "employee_name",
        et."id"::text AS "expense_type_id", et."name" AS "expense_type",
        op."amount_djf", op."units_per_usd", op."amount_usd", op."version",
        COALESCE(docs."count", 0)::int AS "documents", COALESCE(docs."invoice", FALSE) AS "invoice_attachment",
        COUNT(*) OVER ()::int AS "total"
      FROM "operations" op
      JOIN "orders" o ON o."id" = op."order_id"
      JOIN "customers" c ON c."id" = op."customer_id"
      JOIN "employees" e ON e."id" = op."paid_by_employee_id"
      JOIN "expense_types" et ON et."id" = op."expense_type_id"
      LEFT JOIN LATERAL (
        SELECT COUNT(*) AS "count", BOOL_OR(d."category" = 'INVOICE_ATTACHMENT') AS "invoice"
        FROM "operation_documents" d
        WHERE d."operation_id" = op."id" AND d."replaced_at" IS NULL
      ) docs ON TRUE
      WHERE TRUE ${where}
      ORDER BY op."operation_date" DESC, op."file_number" DESC
      ${pageSql}`,
    db.$queryRaw<
      { total_usd: Prisma.Decimal | null; orders: number; operations: number; invoices: number }[]
    >`
      SELECT SUM(op."amount_usd") AS "total_usd", COUNT(DISTINCT op."order_id")::int AS "orders",
        COUNT(*)::int AS "operations",
        COUNT(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM "operation_documents" d
          WHERE d."operation_id" = op."id" AND d."replaced_at" IS NULL
            AND d."category" = 'INVOICE_ATTACHMENT'
        ))::int AS "invoices"
      FROM "operations" op WHERE TRUE ${where}`,
  ]);
  const total = totals[0];
  return {
    period: period(filters),
    totals: {
      totalUsd: money(total?.total_usd),
      orders: total?.orders ?? 0,
      operations: total?.operations ?? 0,
      invoiceAttachments: total?.invoices ?? 0,
    },
    rows: pageOf(rows.map(toOperationRow), total?.operations ?? 0, window),
  };
}

function toOperationRow(row: OperationRow): OperationExpenseRow {
  return {
    operationId: row.operation_id,
    fileNumber: row.file_number,
    operationDate: dateOnlyFromDb(row.operation_date),
    operationType: row.operation_type,
    order: { id: row.order_id, orderNumber: row.order_number },
    customer: { id: row.customer_id, code: row.customer_code, name: row.customer_name },
    employee: { id: row.employee_id, code: row.employee_code, name: row.employee_name },
    expenseType: { id: row.expense_type_id, name: row.expense_type },
    amountDjf: money(row.amount_djf),
    unitsPerUsd: new Prisma.Decimal(row.units_per_usd).toFixed(8),
    amountUsd: money(row.amount_usd),
    version: row.version,
    invoiceAttachment: row.invoice_attachment,
    documents: row.documents,
  };
}

// ---------------------------------------------------------------------------
// Expenses by order
// ---------------------------------------------------------------------------

/** The order's customer entries counted as its expenses, in the period (aliases lt, orig). */
function orderExpenseEntriesSql(range: {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}): Prisma.Sql {
  return Prisma.sql`lt."account_type" = 'CUSTOMER' AND lt."order_id" IS NOT NULL
    AND ${EFFECTIVE_KIND} IN ${ORDER_EXPENSE_KINDS}
    ${dateRangeSql(Prisma.sql`lt."transaction_date"`, range)}`;
}

interface ExpenseOrderRow {
  order_id: string;
  order_number: string;
  order_date: Date;
  status: OrderStatus;
  shipment_type: ShipmentType;
  planned_20ft: number | null;
  planned_40ft: number | null;
  bulk_quantity: Prisma.Decimal | null;
  bulk_quantity_unit: BulkQuantityUnit | null;
  shipped: Prisma.Decimal | null;
  customer_id: string;
  customer_code: string;
  customer_name: string;
  operations: number;
  charges_usd: Prisma.Decimal;
  operations_usd: Prisma.Decimal;
  other_usd: Prisma.Decimal;
  total_usd: Prisma.Decimal;
  total: number;
}

/**
 * Expenses by order (client "Shows all order-related expenses, grouped by
 * order"; ADR 0010): for each order with entries in the period, everything
 * debited to its customer for it, net of reversals and corrections: order
 * charges, operations and manual order-related expenses.
 */
export async function expensesByOrder(
  db: DbClient,
  filters: ExpensesByOrderParameters,
  window: RowWindow,
): Promise<ExpensesByOrderReport> {
  const where = orderFilterSql({ ...filters, from: undefined, to: undefined });
  const { limit, offset } = windowOf(window);
  const pageSql = limit === null ? Prisma.empty : Prisma.sql`LIMIT ${limit} OFFSET ${offset}`;
  const sums = Prisma.sql`
    SELECT lt."order_id",
      SUM(CASE WHEN ${EFFECTIVE_KIND} = 'ORDER_CHARGE' THEN ${CHARGED_USD} ELSE 0 END) AS "charges_usd",
      SUM(CASE WHEN ${EFFECTIVE_KIND} IN ('OPERATION_EXPENSE', 'OPERATION_ADJUSTMENT') THEN ${CHARGED_USD} ELSE 0 END) AS "operations_usd",
      SUM(CASE WHEN ${EFFECTIVE_KIND} = 'EXPENSE' THEN ${CHARGED_USD} ELSE 0 END) AS "other_usd",
      SUM(${CHARGED_USD}) AS "total_usd",
      COUNT(DISTINCT lt."operation_id") AS "operations"
    FROM "ledger_transactions" lt
    LEFT JOIN "ledger_transactions" orig ON orig."id" = lt."reverses_id"
    WHERE ${orderExpenseEntriesSql(filters)}
    GROUP BY lt."order_id"`;
  const [rows, totals] = await Promise.all([
    db.$queryRaw<ExpenseOrderRow[]>`
      WITH sums AS (${sums})
      SELECT o."id"::text AS "order_id", o."order_number", o."order_date", o."status", o."shipment_type",
        o."planned_20ft", o."planned_40ft", o."bulk_quantity", o."bulk_quantity_unit",
        (SELECT SUM(l."quantity") FROM "waybill_lines" l
          WHERE l."order_id" = o."id" AND l."released_at" IS NULL) AS "shipped",
        c."id"::text AS "customer_id", c."code" AS "customer_code", c."company_name" AS "customer_name",
        s."operations"::int AS "operations", s."charges_usd", s."operations_usd", s."other_usd", s."total_usd",
        COUNT(*) OVER ()::int AS "total"
      FROM sums s
      JOIN "orders" o ON o."id" = s."order_id"
      JOIN "customers" c ON c."id" = o."customer_id"
      WHERE TRUE ${where}
      ORDER BY o."order_date" DESC, o."order_number" ASC
      ${pageSql}`,
    db.$queryRaw<{ total_usd: Prisma.Decimal | null; orders: number; operations: number }[]>`
      SELECT SUM(${CHARGED_USD}) AS "total_usd", COUNT(DISTINCT lt."order_id")::int AS "orders",
        COUNT(DISTINCT lt."operation_id")::int AS "operations"
      FROM "ledger_transactions" lt
      LEFT JOIN "ledger_transactions" orig ON orig."id" = lt."reverses_id"
      JOIN "orders" o ON o."id" = lt."order_id"
      WHERE ${orderExpenseEntriesSql(filters)} ${where}`,
  ]);
  const total = totals[0];
  const totalUsd = new Prisma.Decimal(total?.total_usd ?? 0);
  const orders = total?.orders ?? 0;
  return {
    period: period(filters),
    totals: {
      totalUsd: money(totalUsd),
      orders,
      operations: total?.operations ?? 0,
      averagePerOrderUsd: money(
        orders === 0
          ? 0
          : totalUsd.dividedBy(orders).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP),
      ),
    },
    rows: pageOf(rows.map(toExpenseOrderRow), orders, window),
  };
}

function toExpenseOrderRow(row: ExpenseOrderRow): ExpensesByOrderRow {
  return {
    order: {
      id: row.order_id,
      orderNumber: row.order_number,
      orderDate: dateOnlyFromDb(row.order_date),
      status: row.status,
    },
    customer: { id: row.customer_id, code: row.customer_code, name: row.customer_name },
    progress: progressOf(row),
    operations: row.operations,
    orderChargesUsd: money(row.charges_usd),
    operationsUsd: money(row.operations_usd),
    otherUsd: money(row.other_usd),
    totalUsd: money(row.total_usd),
  };
}

// ---------------------------------------------------------------------------
// One order's expense lines (Expenses by order panel, customer operation report)
// ---------------------------------------------------------------------------

interface LineEntryRow {
  effective_kind: LedgerEntryKind;
  charged: Prisma.Decimal;
  transaction_date: Date;
  operation_id: string | null;
  order_charge_id: string | null;
  root_id: string;
}

/**
 * An order's expenses, one line per source (a charge line, an operation, a
 * manual expense) with its net amount in the period (all time without one).
 * Sources that net to zero (a superseded charge, a reversed expense) are
 * left out; the total is the sum of the lines, as in Expenses by order.
 */
export async function orderExpenseLines(
  db: DbClient,
  orderId: string,
  range: { readonly from?: string | undefined; readonly to?: string | undefined },
): Promise<OrderExpenseLines> {
  const facts = await loadOrderFacts(db, {
    where: Prisma.sql`AND o."id" = ${orderId}::uuid`,
    orderBy: Prisma.sql`o."id"`,
    limit: 1,
  });
  const fact = facts.rows[0];
  if (!fact) throw errors.notFound();

  const [entries, customer] = await Promise.all([
    db.$queryRaw<LineEntryRow[]>`
      SELECT ${EFFECTIVE_KIND} AS "effective_kind", ${CHARGED_USD} AS "charged", lt."transaction_date",
        lt."operation_id"::text AS "operation_id", lt."order_charge_id"::text AS "order_charge_id",
        COALESCE(lt."reverses_id", lt."id")::text AS "root_id"
      FROM "ledger_transactions" lt
      LEFT JOIN "ledger_transactions" orig ON orig."id" = lt."reverses_id"
      WHERE lt."order_id" = ${orderId}::uuid AND ${orderExpenseEntriesSql(range)}
      ORDER BY lt."sequence"`,
    db.customer.findUniqueOrThrow({
      where: { id: fact.customer.id },
      select: { customerName: true },
    }),
  ]);

  const sources = new Map<
    string,
    { source: OrderExpenseLine['source']; id: string; amount: Prisma.Decimal; date: Date }
  >();
  for (const entry of entries) {
    const key =
      entry.effective_kind === 'ORDER_CHARGE'
        ? { source: 'ORDER_CHARGE' as const, id: entry.order_charge_id ?? entry.root_id }
        : entry.effective_kind === 'EXPENSE'
          ? { source: 'EXPENSE' as const, id: entry.root_id }
          : { source: 'OPERATION' as const, id: entry.operation_id ?? entry.root_id };
    const mapKey = `${key.source}:${key.id}`;
    const current = sources.get(mapKey);
    sources.set(mapKey, {
      ...key,
      amount: (current?.amount ?? ZERO).plus(entry.charged),
      date: current?.date ?? entry.transaction_date,
    });
  }
  const kept = [...sources.values()].filter((source) => !source.amount.isZero());

  const ids = (source: OrderExpenseLine['source']) =>
    kept.filter((item) => item.source === source).map((item) => item.id);
  const [charges, operations, expenses] = await Promise.all([
    db.orderCharge.findMany({
      where: { id: { in: ids('ORDER_CHARGE') } },
      select: { id: true, kind: true, quantity: true },
    }),
    db.operation.findMany({
      where: { id: { in: ids('OPERATION') } },
      select: {
        id: true,
        fileNumber: true,
        operationType: true,
        operationDate: true,
        expenseType: { select: { name: true } },
        documents: {
          where: { replacedAt: null },
          select: { category: true, fileName: true },
          orderBy: { uploadedAt: 'asc' },
        },
      },
    }),
    db.ledgerTransaction.findMany({
      where: { id: { in: ids('EXPENSE') } },
      select: {
        id: true,
        number: true,
        transactionDate: true,
        remarks: true,
        expenseType: { select: { name: true } },
        document: { select: { fileName: true } },
      },
    }),
  ]);
  const chargeById = new Map(charges.map((row) => [row.id, row]));
  const operationById = new Map(operations.map((row) => [row.id, row]));
  const expenseById = new Map(expenses.map((row) => [row.id, row]));

  const lines: OrderExpenseLine[] = kept.map((item) => {
    const amountUsd = money(item.amount);
    if (item.source === 'ORDER_CHARGE') {
      const charge = chargeById.get(item.id);
      return {
        source: item.source,
        reference: charge?.kind === 'FILE_COST' ? 'File Cost' : 'Service Charge',
        referenceId: null,
        description: charge ? chargeDescription(charge.kind, charge.quantity) : 'Order charge',
        expenseType: null,
        date: dateOnlyFromDb(item.date),
        amountUsd,
        documents: [],
        invoiceAttached: false,
      };
    }
    if (item.source === 'OPERATION') {
      const operation = operationById.get(item.id);
      return {
        source: item.source,
        reference: operation?.fileNumber ?? '',
        referenceId: operation?.id ?? null,
        description: operation ? OPERATION_TYPE_LABELS[operation.operationType] : 'Operation',
        expenseType: operation?.expenseType.name ?? null,
        date: dateOnlyFromDb(operation?.operationDate ?? item.date),
        amountUsd,
        documents: (operation?.documents ?? []).map((document) => ({
          category: DOCUMENT_CATEGORY_LABELS[document.category],
          fileName: document.fileName,
        })),
        invoiceAttached: (operation?.documents ?? []).some(
          (document) => document.category === 'INVOICE_ATTACHMENT',
        ),
      };
    }
    const expense = expenseById.get(item.id);
    return {
      source: item.source,
      reference: expense?.number ?? '',
      referenceId: expense?.id ?? null,
      description: expense?.remarks ?? expense?.expenseType?.name ?? 'Order expense',
      expenseType: expense?.expenseType?.name ?? null,
      date: dateOnlyFromDb(expense?.transactionDate ?? item.date),
      amountUsd,
      documents: expense?.document
        ? [{ category: 'Expense invoice', fileName: expense.document.fileName }]
        : [],
      invoiceAttached: expense?.document !== null && expense?.document !== undefined,
    };
  });
  const SOURCE_ORDER = { ORDER_CHARGE: 0, OPERATION: 1, EXPENSE: 2 } as const;
  lines.sort(
    (a, b) =>
      SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source] ||
      a.date.localeCompare(b.date) ||
      a.reference.localeCompare(b.reference),
  );

  return {
    order: {
      id: fact.id,
      orderNumber: fact.orderNumber,
      orderDate: dateOnlyFromDb(fact.orderDate),
      status: fact.status,
      goodsDescription: fact.goodsDescription,
      agent: fact.agent.name,
      progress: fact.progress,
      operations: fact.operations,
    },
    customer: { ...fact.customer, contactName: customer.customerName },
    period: period(range),
    lines,
    totalUsd: money(lines.reduce((sum, line) => sum.plus(line.amountUsd), ZERO)),
    attachments: lines.reduce((sum, line) => sum + line.documents.length, 0),
  };
}

// ---------------------------------------------------------------------------
// Overview figures
// ---------------------------------------------------------------------------

/** Net amounts charged to customers or employees in the period (expense groups only). */
export async function expensesInPeriod(
  db: DbClient,
  accountType: AccountType,
  range: { readonly from?: string | undefined; readonly to?: string | undefined },
): Promise<string> {
  const rows = await db.$queryRaw<{ total: Prisma.Decimal | null }[]>`
    SELECT SUM(${CHARGED_USD}) AS "total"
    FROM "ledger_transactions" lt
    LEFT JOIN "ledger_transactions" orig ON orig."id" = lt."reverses_id"
    WHERE lt."account_type" = ${accountType}::"ledger_account_type"
      AND ${EFFECTIVE_KIND} IN ${ORDER_EXPENSE_KINDS}
      ${dateRangeSql(Prisma.sql`lt."transaction_date"`, range)}`;
  return money(rows[0]?.total);
}
