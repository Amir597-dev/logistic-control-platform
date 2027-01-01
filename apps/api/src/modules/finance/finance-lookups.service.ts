import type {
  FinanceAccount,
  FinanceAccountOptionsQuery,
  FinanceAccountParams,
  FinanceConversion,
  FinanceConversionQuery,
  FinanceExpenseTypeOption,
  FinanceOperationOption,
  FinanceOrderMatch,
  FinanceOrderOption,
  FinanceOrderOptionsQuery,
} from '@lcs/contracts';

import { dateOnlyFromDb } from '../../lib/dates.js';
import { errors } from '../../lib/errors.js';
import { containsText, moneyToString } from '../../lib/persistence.js';
import type { Prisma, PrismaClient } from '../../lib/prisma.js';
import type { ExchangeRateService } from '../master-data/index.js';
import { containerSearch, matchedContainers } from '../orders/index.js';
import { balancesOf } from './balances.js';
import { toUsd } from './conversion.js';
import { rateFor } from './rates.js';

interface FinanceLookupDeps {
  readonly prisma: PrismaClient;
  readonly exchangeRates: ExchangeRateService;
}

/** The most options an option endpoint returns; a search narrows the choice. */
const OPTION_LIMIT = 20;

const ORDER_OPTION_SELECT = {
  id: true,
  orderNumber: true,
  orderDate: true,
  status: true,
  customer: { select: { id: true, code: true, companyName: true } },
} as const satisfies Prisma.OrderSelect;

type OrderOptionRow = Prisma.OrderGetPayload<{ select: typeof ORDER_OPTION_SELECT }>;

export function toOrderOption(row: OrderOptionRow): FinanceOrderOption {
  return {
    id: row.id,
    orderNumber: row.orderNumber,
    orderDate: dateOnlyFromDb(row.orderDate),
    status: row.status,
    customer: row.customer,
  };
}

export { ORDER_OPTION_SELECT };

/**
 * Read-only helpers of the finance screens: accounts with their balances,
 * the conversion preview (the API converts exactly as posting will), expense
 * types, orders and their operations for order-related expenses and invoices.
 */
export class FinanceLookupService {
  constructor(private readonly deps: FinanceLookupDeps) {}

  /** Active customers or employees matching the search, with their balances. */
  async accountOptions(query: FinanceAccountOptionsQuery): Promise<FinanceAccount[]> {
    const { prisma } = this.deps;
    if (query.accountType === 'CUSTOMER') {
      const text = query.search ? containsText(query.search) : undefined;
      const rows = await prisma.customer.findMany({
        where: {
          archivedAt: null,
          ...(text ? { OR: [{ code: text }, { companyName: text }, { customerName: text }] } : {}),
        },
        orderBy: [{ companyName: 'asc' }, { code: 'asc' }],
        take: OPTION_LIMIT,
        select: CUSTOMER_SELECT,
      });
      const balances = await balancesOf(
        prisma,
        'CUSTOMER',
        rows.map((row) => row.id),
      );
      return rows.map((row) => customerAccount(row, balances.get(row.id)));
    }
    const text = query.search ? containsText(query.search) : undefined;
    const rows = await prisma.employee.findMany({
      where: { archivedAt: null, ...(text ? { OR: [{ code: text }, { fullName: text }] } : {}) },
      orderBy: [{ fullName: 'asc' }, { code: 'asc' }],
      take: OPTION_LIMIT,
      select: EMPLOYEE_SELECT,
    });
    const balances = await balancesOf(
      prisma,
      'EMPLOYEE',
      rows.map((row) => row.id),
    );
    return rows.map((row) => employeeAccount(row, balances.get(row.id)));
  }

  /** One account (archived included) with its current balance. */
  async account(params: FinanceAccountParams): Promise<FinanceAccount> {
    const { prisma } = this.deps;
    if (params.accountType === 'CUSTOMER') {
      const row = await prisma.customer.findUnique({
        where: { id: params.id },
        select: CUSTOMER_SELECT,
      });
      if (!row) throw errors.notFound();
      const balances = await balancesOf(prisma, 'CUSTOMER', [row.id]);
      return customerAccount(row, balances.get(row.id));
    }
    const row = await prisma.employee.findUnique({
      where: { id: params.id },
      select: EMPLOYEE_SELECT,
    });
    if (!row) throw errors.notFound();
    const balances = await balancesOf(prisma, 'EMPLOYEE', [row.id]);
    return employeeAccount(row, balances.get(row.id));
  }

  async conversion(query: FinanceConversionQuery): Promise<FinanceConversion> {
    const rate = await rateFor(
      this.deps.prisma,
      this.deps.exchangeRates,
      query.currency,
      query.date,
    );
    return {
      currency: query.currency,
      date: query.date,
      rate: rate?.snapshot ?? null,
      amountUsd:
        rate && query.amount !== undefined
          ? moneyToString(toUsd(query.amount, rate.unitsPerUsd))
          : null,
    };
  }

  async expenseTypeOptions(): Promise<FinanceExpenseTypeOption[]> {
    return this.deps.prisma.expenseType.findMany({
      where: { archivedAt: null },
      orderBy: [{ name: 'asc' }],
      select: { id: true, code: true, name: true },
    });
  }

  /** Orders of any status (expenses and invoices may follow completion), newest first. */
  async orderOptions(query: FinanceOrderOptionsQuery): Promise<FinanceOrderMatch[]> {
    const text = query.search ? containsText(query.search) : undefined;
    const rows = await this.deps.prisma.order.findMany({
      where: {
        ...(query.customerId ? { customerId: query.customerId } : {}),
        ...(query.search && text
          ? {
              OR: [
                { orderNumber: text },
                { customer: { is: { companyName: text } } },
                { customer: { is: { code: text } } },
                { containers: { some: containerSearch(query.search) } },
              ],
            }
          : {}),
      },
      orderBy: [{ orderDate: 'desc' }, { createdAt: 'desc' }],
      take: OPTION_LIMIT,
      select: ORDER_OPTION_SELECT,
    });
    const matched = await matchedContainers(
      this.deps.prisma,
      rows.map((row) => row.id),
      query.search,
    );
    return rows.map((row) => ({
      ...toOrderOption(row),
      matchedContainer: matched.get(row.id) ?? null,
    }));
  }

  async order(id: string): Promise<FinanceOrderOption> {
    const row = await this.deps.prisma.order.findUnique({
      where: { id },
      select: ORDER_OPTION_SELECT,
    });
    if (!row) throw errors.notFound();
    return toOrderOption(row);
  }

  async orderOperations(orderId: string): Promise<FinanceOperationOption[]> {
    const order = await this.deps.prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true },
    });
    if (!order) throw errors.notFound();
    const rows = await this.deps.prisma.operation.findMany({
      where: { orderId },
      orderBy: [{ fileSequence: 'asc' }],
      select: {
        id: true,
        fileNumber: true,
        operationType: true,
        operationDate: true,
        amountUsd: true,
        expenseType: { select: { name: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      fileNumber: row.fileNumber,
      operationType: row.operationType,
      operationDate: dateOnlyFromDb(row.operationDate),
      expenseTypeName: row.expenseType.name,
      amountUsd: moneyToString(row.amountUsd),
    }));
  }
}

const CUSTOMER_SELECT = {
  id: true,
  code: true,
  companyName: true,
  customerName: true,
  archivedAt: true,
} as const satisfies Prisma.CustomerSelect;

const EMPLOYEE_SELECT = {
  id: true,
  code: true,
  fullName: true,
  archivedAt: true,
  department: { select: { name: true } },
} as const satisfies Prisma.EmployeeSelect;

const ZERO = '0.0000';

function customerAccount(
  row: Prisma.CustomerGetPayload<{ select: typeof CUSTOMER_SELECT }>,
  balance: string | undefined,
): FinanceAccount {
  return {
    accountType: 'CUSTOMER',
    id: row.id,
    code: row.code,
    name: row.companyName,
    secondary: row.customerName,
    archived: row.archivedAt !== null,
    balanceUsd: balance ?? ZERO,
  };
}

function employeeAccount(
  row: Prisma.EmployeeGetPayload<{ select: typeof EMPLOYEE_SELECT }>,
  balance: string | undefined,
): FinanceAccount {
  return {
    accountType: 'EMPLOYEE',
    id: row.id,
    code: row.code,
    name: row.fullName,
    secondary: row.department.name,
    archived: row.archivedAt !== null,
    balanceUsd: balance ?? ZERO,
  };
}
