import {
  CONTAINER_SIZE_LABELS,
  type CreateInvoiceCommand,
  type InvoicedCost,
  type InvoiceDraftLine,
  type InvoiceLineSource,
  ORDER_CHARGE_KINDS,
  ORDER_CHARGE_LABELS,
  type OrderChargeKind,
} from '@lcs/contracts';

import { errors } from '../../lib/errors.js';
import { moneyToString } from '../../lib/persistence.js';
import { type DbClient, Prisma } from '../../lib/prisma.js';

/**
 * A cost the order's customer owes, as the invoice line that bills it: the
 * exact amount the customer's ledger holds for it, plus how it was paid.
 */
interface OrderCost {
  /** Finds the invoices that bill it: a charge by its kind, other costs by their id. */
  readonly key: string;
  readonly source: InvoiceLineSource;
  readonly description: string;
  readonly quantity: Prisma.Decimal;
  readonly unitPriceUsd: Prisma.Decimal;
  readonly amountUsd: Prisma.Decimal;
  readonly supplierReference: string | null;
  readonly costQuantity: Prisma.Decimal | null;
  readonly unitCostDjf: Prisma.Decimal | null;
  readonly orderChargeId: string | null;
  readonly operation: { readonly id: string; readonly fileNumber: string } | null;
  readonly ledgerEntry: { readonly id: string; readonly number: string } | null;
}

export interface OrderCosts {
  /** Costs on no invoice of the order's customer that is not cancelled. */
  readonly open: readonly OrderCost[];
  /** Costs on invoices that are not cancelled, with what changed since. */
  readonly invoiced: readonly InvoicedCost[];
  /** The number of the invoice that bills a cost, by the cost's key. */
  readonly invoiceByKey: ReadonlyMap<string, string>;
  readonly all: readonly OrderCost[];
}

const ONE = new Prisma.Decimal(1);
const ZERO = new Prisma.Decimal(0);

/** Lines billing one of the costs; a hand-typed line has no source. */
const BILLS_A_COST = {
  OR: [
    { orderChargeId: { not: null } },
    { operationId: { not: null } },
    { ledgerTransactionId: { not: null } },
  ],
} as const satisfies Prisma.InvoiceLineWhereInput;

/**
 * What the order's customer owes for the order and which of it is invoiced
 * (ADR 0015): the charge lines in force, every operation, and the customer's
 * Finance expenses for the order that are neither reversed nor linked to an
 * operation.
 *
 * A charge is invoiced when an invoice of the order's present customer bills
 * its kind, because a recalculated charge is a new row. An operation or
 * expense is matched by its id. Cancelled invoices do not count.
 */
export async function orderCosts(
  db: DbClient,
  order: { readonly id: string; readonly customerId: string },
): Promise<OrderCosts> {
  // One after another: inside a transaction they share a connection.
  const charges = await db.orderCharge.findMany({
    where: { orderId: order.id, supersededAt: null },
    select: { id: true, kind: true, quantity: true, rateUsd: true, amountUsd: true },
  });
  const operations = await db.operation.findMany({
    where: { orderId: order.id },
    orderBy: { fileSequence: 'asc' },
    select: {
      id: true,
      fileNumber: true,
      amountUsd: true,
      supplierReference: true,
      quantity: true,
      unitCostDjf: true,
      expenseType: { select: { name: true } },
    },
  });
  const expenses = await db.ledgerTransaction.findMany({
    where: {
      kind: 'EXPENSE',
      customerId: order.customerId,
      orderId: order.id,
      operationId: null,
      reversedBy: { is: null },
    },
    orderBy: { sequence: 'asc' },
    select: {
      id: true,
      number: true,
      currency: true,
      amount: true,
      amountUsd: true,
      expenseType: { select: { name: true } },
    },
  });
  const lines = await db.invoiceLine.findMany({
    where: {
      invoice: { is: { orderId: order.id, status: { not: 'CANCELLED' } } },
      ...BILLS_A_COST,
    },
    orderBy: [{ invoice: { sequence: 'asc' } }, { lineNumber: 'asc' }],
    select: {
      amountUsd: true,
      invoice: {
        select: {
          id: true,
          number: true,
          status: true,
          customerId: true,
          customer: { select: { companyName: true } },
        },
      },
      orderCharge: { select: { kind: true } },
      operation: {
        select: { id: true, fileNumber: true, expenseType: { select: { name: true } } },
      },
      ledgerTransaction: {
        select: { id: true, number: true, expenseType: { select: { name: true } } },
      },
    },
  });

  const all: OrderCost[] = [
    ...charges
      .sort((a, b) => ORDER_CHARGE_KINDS.indexOf(a.kind) - ORDER_CHARGE_KINDS.indexOf(b.kind))
      .map((charge) => ({
        ...NO_DETAILS,
        key: chargeKey(charge.kind),
        source: chargeSource(charge.kind),
        description: chargeDescription(charge.kind, charge.quantity),
        quantity: charge.quantity,
        unitPriceUsd: charge.rateUsd,
        amountUsd: charge.amountUsd,
        orderChargeId: charge.id,
      })),
    // Quantity 1 at the exact USD amount: a converted unit price is rounded, and
    // quantity x rounded price can miss the ledger's amount by cents.
    ...operations.map((operation) => ({
      ...NO_DETAILS,
      key: operationKey(operation.id),
      source: 'OPERATION' as const,
      description: operation.expenseType.name,
      quantity: ONE,
      unitPriceUsd: operation.amountUsd,
      amountUsd: operation.amountUsd,
      supplierReference: operation.supplierReference,
      costQuantity: operation.quantity,
      unitCostDjf: operation.unitCostDjf,
      operation: { id: operation.id, fileNumber: operation.fileNumber },
    })),
    ...expenses.map((expense) => ({
      ...NO_DETAILS,
      key: expenseKey(expense.id),
      source: 'EXPENSE' as const,
      description: expense.expenseType?.name ?? EXPENSE_NAME,
      quantity: ONE,
      unitPriceUsd: expense.amountUsd,
      amountUsd: expense.amountUsd,
      costQuantity: expense.currency === 'DJF' ? ONE : null,
      unitCostDjf: expense.currency === 'DJF' ? expense.amount : null,
      ledgerEntry: { id: expense.id, number: expense.number },
    })),
  ];
  const costByKey = new Map(all.map((cost) => [cost.key, cost]));

  // One row per cost and invoice: an old invoice may bill a cost on several lines.
  const groups = new Map<string, BilledCost>();
  const totalByKey = new Map<string, Prisma.Decimal>();
  const invoiceByKey = new Map<string, string>();
  for (const line of lines) {
    const billed = billedCost(line);
    if (!billed) continue;
    const ownCustomer = line.invoice.customerId === order.customerId;
    const id = `${line.invoice.id} ${billed.key}`;
    const earlier = groups.get(id);
    groups.set(id, {
      ...billed,
      invoice: line.invoice,
      ownCustomer,
      amountUsd: (earlier?.amountUsd ?? ZERO).plus(line.amountUsd),
    });
    if (ownCustomer) {
      totalByKey.set(billed.key, (totalByKey.get(billed.key) ?? ZERO).plus(line.amountUsd));
      invoiceByKey.set(billed.key, line.invoice.number);
    }
  }

  return {
    all,
    open: all.filter((cost) => !invoiceByKey.has(cost.key)),
    invoiceByKey,
    invoiced: [...groups.values()].map((group): InvoicedCost => {
      const current = group.ownCustomer ? costByKey.get(group.key) : undefined;
      return {
        description: group.description,
        source: group.source,
        invoice: {
          id: group.invoice.id,
          number: group.invoice.number,
          status: group.invoice.status,
          customerName: group.invoice.customer.companyName,
        },
        invoicedUsd: moneyToString(group.amountUsd),
        currentUsd: current ? moneyToString(current.amountUsd) : null,
        issue: !group.ownCustomer
          ? 'OTHER_CUSTOMER'
          : !current
            ? 'NOT_APPLICABLE'
            : current.amountUsd.equals(group.amountUsd) ||
                // An old invoice pair may have split the cost between them.
                current.amountUsd.equals(totalByKey.get(group.key) ?? ZERO)
              ? null
              : 'AMOUNT_CHANGED',
        operation: group.operation,
        ledgerEntry: group.ledgerEntry,
      };
    }),
  };
}

/** A cost as the draft offers it. */
export function toDraftLine(cost: OrderCost): InvoiceDraftLine {
  return {
    description: cost.description,
    quantity: cost.quantity.toFixed(4),
    unitPriceUsd: moneyToString(cost.unitPriceUsd),
    amountUsd: moneyToString(cost.amountUsd),
    source: cost.source,
    supplierReference: cost.supplierReference,
    costQuantity: cost.costQuantity?.toFixed(4) ?? null,
    unitCostDjf: cost.unitCostDjf ? moneyToString(cost.unitCostDjf) : null,
    orderChargeId: cost.orderChargeId,
    operation: cost.operation,
    ledgerEntry: cost.ledgerEntry,
  };
}

type RequestLine = CreateInvoiceCommand['lines'][number];

/** Whether the line bills a cost of the order rather than being typed by hand. */
function sourceKey(line: RequestLine): string | undefined {
  return line.orderChargeId ?? line.operationId ?? line.ledgerTransactionId ?? undefined;
}

const REFRESH = 'Refresh the costs and check the lines again';

/**
 * The cost behind each requested line, checked for issuing (ADR 0015): it is
 * a cost of this order and customer, on no other invoice that is not
 * cancelled, and the line has its present amount. A line typed by hand gives
 * undefined. The order must be locked: that is what keeps two invoices, or an
 * invoice and a reversal or correction of its costs, from both going through.
 */
export async function billedCosts(
  tx: DbClient,
  order: { readonly id: string; readonly customerId: string } | null,
  lines: readonly RequestLine[],
): Promise<readonly (OrderCost | undefined)[]> {
  if (!lines.some(sourceKey)) return lines.map(() => undefined);
  if (!order) throw errors.validation({ orderId: "An order's costs need the linked order" });

  const costs = await orderCosts(tx, order);
  const costById = new Map(
    costs.all.map((cost) => [
      cost.orderChargeId ?? cost.operation?.id ?? cost.ledgerEntry?.id,
      cost,
    ]),
  );
  const wrong: Record<string, string> = {};
  const outdated: Record<string, string> = {};
  const seen = new Set<string>();
  const result: (OrderCost | undefined)[] = [];
  for (const [index, line] of lines.entries()) {
    const id = sourceKey(line);
    const cost = id === undefined ? undefined : costById.get(id);
    result.push(cost);
    if (id === undefined) continue;
    const field = `lines.${String(index)}.description`;
    if (!cost) {
      const reason = await missingCost(tx, order.id, line);
      (reason.outdated ? outdated : wrong)[field] = reason.message;
      continue;
    }
    const invoice = costs.invoiceByKey.get(cost.key);
    if (seen.has(id)) wrong[field] = 'This cost is already on another line of this invoice';
    else if (invoice) outdated[field] = `Already invoiced on ${invoice}. ${REFRESH}`;
    else if (!cost.quantity.equals(line.quantity) || !cost.unitPriceUsd.equals(line.unitPriceUsd)) {
      outdated[field] =
        `The amount must be USD ${cost.amountUsd.toFixed(2)}, as on the ledger. ${REFRESH}`;
    }
    seen.add(id);
  }
  if (Object.keys(wrong).length > 0) throw errors.validation({ ...outdated, ...wrong });
  if (Object.keys(outdated).length > 0) {
    throw errors.conflict(`The order's costs changed. ${REFRESH}`, outdated);
  }
  return result;
}

async function missingCost(
  tx: DbClient,
  orderId: string,
  line: RequestLine,
): Promise<{ readonly message: string; readonly outdated: boolean }> {
  if (line.orderChargeId) {
    const charge = await tx.orderCharge.findUnique({
      where: { id: line.orderChargeId },
      select: { orderId: true },
    });
    return charge?.orderId === orderId
      ? { message: `This charge was recalculated. ${REFRESH}`, outdated: true }
      : { message: 'This charge belongs to another order', outdated: false };
  }
  if (line.operationId)
    return { message: 'This operation belongs to another order', outdated: false };
  const entry = await tx.ledgerTransaction.findFirst({
    where: { id: line.ledgerTransactionId ?? '', kind: 'EXPENSE', orderId },
    select: { reversedBy: { select: { number: true } } },
  });
  return entry?.reversedBy
    ? {
        message: `This expense was reversed by ${entry.reversedBy.number}. ${REFRESH}`,
        outdated: true,
      }
    : {
        message: "This is not an expense of the invoice's customer for this order",
        outdated: false,
      };
}

const EXPENSE_NAME = 'Expense';

const NO_DETAILS = {
  supplierReference: null,
  costQuantity: null,
  unitCostDjf: null,
  orderChargeId: null,
  operation: null,
  ledgerEntry: null,
} as const;

const chargeKey = (kind: OrderChargeKind) => `charge ${kind}`;
const operationKey = (id: string) => `operation ${id}`;
const expenseKey = (id: string) => `expense ${id}`;

export function chargeSource(kind: OrderChargeKind): InvoiceLineSource {
  return kind === 'FILE_COST' ? 'FILE_COST' : 'SERVICE_CHARGE';
}

function chargeDescription(kind: OrderChargeKind, quantity: Prisma.Decimal): string {
  switch (kind) {
    case 'FILE_COST':
      return 'File Cost';
    case 'SERVICE_CHARGE_20FT':
      return `Service Charge — ${quantity.toFixed()} × ${CONTAINER_SIZE_LABELS.FT20}`;
    case 'SERVICE_CHARGE_40FT':
      return `Service Charge — ${quantity.toFixed()} × ${CONTAINER_SIZE_LABELS.FT40}`;
    default:
      return `Service Charge — bulk, ${quantity.toFixed()} t`;
  }
}

interface InvoiceRow {
  readonly id: string;
  readonly number: string;
  readonly status: InvoicedCost['invoice']['status'];
  readonly customerId: string;
  readonly customer: { readonly companyName: string };
}

interface BilledSource {
  readonly key: string;
  readonly source: InvoiceLineSource;
  readonly description: string;
  readonly operation: InvoicedCost['operation'];
  readonly ledgerEntry: InvoicedCost['ledgerEntry'];
}

interface BilledCost extends BilledSource {
  readonly invoice: InvoiceRow;
  readonly ownCustomer: boolean;
  readonly amountUsd: Prisma.Decimal;
}

function billedCost(line: {
  readonly orderCharge: { readonly kind: OrderChargeKind } | null;
  readonly operation: {
    readonly id: string;
    readonly fileNumber: string;
    readonly expenseType: { readonly name: string };
  } | null;
  readonly ledgerTransaction: {
    readonly id: string;
    readonly number: string;
    readonly expenseType: { readonly name: string } | null;
  } | null;
}): BilledSource | undefined {
  const { orderCharge, operation, ledgerTransaction: entry } = line;
  if (orderCharge) {
    return {
      key: chargeKey(orderCharge.kind),
      source: chargeSource(orderCharge.kind),
      description: ORDER_CHARGE_LABELS[orderCharge.kind].name,
      operation: null,
      ledgerEntry: null,
    };
  }
  if (operation) {
    return {
      key: operationKey(operation.id),
      source: 'OPERATION',
      description: operation.expenseType.name,
      operation: { id: operation.id, fileNumber: operation.fileNumber },
      ledgerEntry: null,
    };
  }
  if (entry) {
    return {
      key: expenseKey(entry.id),
      source: 'EXPENSE',
      description: entry.expenseType?.name ?? EXPENSE_NAME,
      operation: null,
      ledgerEntry: { id: entry.id, number: entry.number },
    };
  }
  return undefined;
}
