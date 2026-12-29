import {
  type CorrectionPreview,
  type CorrectionPreviewQuery,
  MAX_OPERATION_OPTIONS,
  type OperationConversion,
  type OperationConversionQuery,
  type OperationEmployeeOptionsQuery,
  type OperationEmployeeRef,
  type OperationExpenseTypeOption,
  type OperationFormDefaults,
  type OperationOrder,
  type OperationOrderMatch,
  type OperationOrderOptionsQuery,
} from '@lcs/contracts';

import { errors } from '../../lib/errors.js';
import { containsText, moneyToString, rateToString } from '../../lib/persistence.js';
import { Prisma, type PrismaClient } from '../../lib/prisma.js';
import type { ExchangeRateService } from '../master-data/index.js';
import { containerSearch, matchedContainers } from '../orders/index.js';
import { djfToUsd } from './conversion.js';
import { ORDER_SELECT, toOperationOrder } from './operation-mapping.js';

interface OperationLookupServiceDeps {
  readonly prisma: PrismaClient;
  readonly exchangeRates: ExchangeRateService;
  readonly maxUploadBytes: number;
}

/** Expense types are few; the form lists all active ones. */
const MAX_EXPENSE_TYPE_OPTIONS = 200;

/**
 * Read-only helpers of the operation screens: the orders to pick, the order
 * bar, active expense types and employees, the form defaults and the USD
 * preview. Posting checks everything again.
 */
export class OperationLookupService {
  constructor(private readonly deps: OperationLookupServiceDeps) {}

  /** Orders by number, goods, customer or container; `open` excludes Completed orders (ADR 0007). */
  async orderOptions(query: OperationOrderOptionsQuery): Promise<OperationOrderMatch[]> {
    const text = query.search ? containsText(query.search) : undefined;
    const rows = await this.deps.prisma.order.findMany({
      where: {
        ...(query.scope === 'open' ? { status: { not: 'COMPLETED' } } : {}),
        ...(query.search && text
          ? {
              OR: [
                { orderNumber: text },
                { goodsDescription: text },
                { customer: { is: { code: text } } },
                { customer: { is: { customerName: text } } },
                { customer: { is: { companyName: text } } },
                { containers: { some: containerSearch(query.search) } },
              ],
            }
          : {}),
      },
      orderBy: [{ orderDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: MAX_OPERATION_OPTIONS,
      select: ORDER_SELECT,
    });
    const matched = await matchedContainers(
      this.deps.prisma,
      rows.map((row) => row.id),
      query.search,
    );
    return rows.map((row) => ({
      ...toOperationOrder(row),
      matchedContainer: matched.get(row.id) ?? null,
    }));
  }

  async order(id: string): Promise<OperationOrder> {
    const row = await this.deps.prisma.order.findUnique({ where: { id }, select: ORDER_SELECT });
    if (!row) throw errors.notFound();
    return toOperationOrder(row);
  }

  async expenseTypeOptions(): Promise<OperationExpenseTypeOption[]> {
    const rows = await this.deps.prisma.expenseType.findMany({
      where: { archivedAt: null },
      orderBy: [{ name: 'asc' }, { code: 'asc' }],
      take: MAX_EXPENSE_TYPE_OPTIONS,
      select: { id: true, code: true, name: true, systemKey: true, defaultValueUsd: true },
    });
    return rows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      systemKey:
        row.systemKey === 'DELIVERY_ORDER' || row.systemKey === 'NO9_APPROVED'
          ? row.systemKey
          : null,
      defaultValueUsd: row.defaultValueUsd === null ? null : moneyToString(row.defaultValueUsd),
    }));
  }

  /** Active employees by code or name, for "Paid by". */
  async employeeOptions(query: OperationEmployeeOptionsQuery): Promise<OperationEmployeeRef[]> {
    const text = query.search ? containsText(query.search) : undefined;
    return this.deps.prisma.employee.findMany({
      where: {
        archivedAt: null,
        ...(text ? { OR: [{ code: text }, { fullName: text }] } : {}),
      },
      orderBy: [{ fullName: 'asc' }, { code: 'asc' }],
      take: MAX_OPERATION_OPTIONS,
      select: { id: true, code: true, fullName: true },
    });
  }

  /** "Paid by" defaults to the signed-in user's employee while it is active. */
  async formDefaults(userId: string): Promise<OperationFormDefaults> {
    const user = await this.deps.prisma.user.findUnique({
      where: { id: userId },
      select: {
        employee: { select: { id: true, code: true, fullName: true, archivedAt: true } },
      },
    });
    const employee = user?.employee;
    return {
      paidBy:
        employee && employee.archivedAt === null
          ? { id: employee.id, code: employee.code, fullName: employee.fullName }
          : null,
      maxUploadBytes: this.deps.maxUploadBytes,
    };
  }

  /** The DJF rate in force on the date and the USD amount, as posting will calculate them. */
  async conversion(query: OperationConversionQuery): Promise<OperationConversion> {
    const rate = await this.deps.exchangeRates.rateOn(this.deps.prisma, 'DJF', query.operationDate);
    return {
      operationDate: query.operationDate,
      rate: rate ? { unitsPerUsd: rate.unitsPerUsd, effectiveDate: rate.effectiveDate } : null,
      amountUsd:
        rate && query.amountDjf !== undefined
          ? moneyToString(djfToUsd(query.amountDjf, rate.unitsPerUsd))
          : null,
    };
  }

  /**
   * What a correction to this amount would record (ADR 0007): the USD value
   * with the rate saved on the operation, and the change from its current
   * version (the correction screen's "Adjustment summary").
   */
  async correctionPreview(id: string, query: CorrectionPreviewQuery): Promise<CorrectionPreview> {
    const operation = await this.deps.prisma.operation.findUnique({
      where: { id },
      select: { amountDjf: true, amountUsd: true, unitsPerUsd: true },
    });
    if (!operation) throw errors.notFound();
    const amountDjf = new Prisma.Decimal(query.amountDjf);
    const amountUsd = djfToUsd(amountDjf, operation.unitsPerUsd);
    return {
      unitsPerUsd: rateToString(operation.unitsPerUsd),
      amountDjf: moneyToString(amountDjf),
      amountUsd: moneyToString(amountUsd),
      differenceDjf: moneyToString(amountDjf.minus(operation.amountDjf)),
      differenceUsd: moneyToString(amountUsd.minus(operation.amountUsd)),
    };
  }
}
