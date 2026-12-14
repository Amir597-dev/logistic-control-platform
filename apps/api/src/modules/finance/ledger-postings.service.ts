import type { CommandContext } from '../../http/auth-context.js';
import type { Clock } from '../../lib/clock.js';
import { businessToday, dateOnlyFromDb, dateOnlyToDb } from '../../lib/dates.js';
import { type DbClient, Prisma } from '../../lib/prisma.js';
import type { OperationLedger } from '../operations/index.js';
import type { OrderChargeLedger } from '../orders/index.js';
import { signedUsd } from './conversion.js';
import type { LedgerWriter } from './ledger-writer.js';

interface LedgerPostingDeps {
  readonly clock: Clock;
  readonly writer: LedgerWriter;
}

const ZERO = new Prisma.Decimal(0);

/**
 * Automatic postings (ADR 0009): order charges and operations post to the
 * ledger in their own transaction, through the ports the orders and
 * operations modules declare. They are corrected at their source, never
 * reversed by hand:
 *  - every order charge line in force debits the order's customer on the
 *    order date; a superseded line, or a line posted to a customer the order
 *    no longer has, is reversed automatically (SOURCE_CORRECTED) and the line
 *    in force is posted;
 *  - an operation debits its customer and its Paid-by employee in DJF with
 *    the operation's rate snapshot; a correction posts the difference between
 *    the operation's amount and what the ledger holds for it, as a debit or
 *    credit adjustment dated on the correction day.
 */
export class LedgerPostingService implements OrderChargeLedger, OperationLedger {
  constructor(private readonly deps: LedgerPostingDeps) {}

  async syncOrderCharges(tx: DbClient, orderId: string, context: CommandContext): Promise<void> {
    const { writer, clock } = this.deps;
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { customerId: true, orderDate: true, orderNumber: true },
    });
    const charges = await tx.orderCharge.findMany({
      where: { orderId },
      select: { id: true, kind: true, amountUsd: true, supersededAt: true },
    });
    const posted = await tx.ledgerTransaction.findMany({
      where: { orderId, kind: 'ORDER_CHARGE', reversedBy: { is: null } },
      orderBy: { sequence: 'asc' },
    });
    const chargeById = new Map(charges.map((charge) => [charge.id, charge]));
    const today = businessToday(clock);

    const kept = new Set<string>();
    for (const entry of posted) {
      const charge = entry.orderChargeId ? chargeById.get(entry.orderChargeId) : undefined;
      const current = charge?.supersededAt === null && entry.customerId === order.customerId;
      if (current && entry.orderChargeId) {
        kept.add(entry.orderChargeId);
        continue;
      }
      const transactionDate = dateOnlyFromDb(entry.transactionDate);
      await writer.post(
        tx,
        {
          accountType: entry.accountType,
          customerId: entry.customerId,
          employeeId: entry.employeeId,
          kind: 'REVERSAL',
          direction: entry.direction === 'DEBIT' ? 'CREDIT' : 'DEBIT',
          // Never before the entry it reverses (an order date can move forward).
          transactionDate: dateOnlyToDb(transactionDate > today ? transactionDate : today),
          currency: entry.currency,
          amount: entry.amount,
          unitsPerUsd: entry.unitsPerUsd,
          exchangeRateId: entry.exchangeRateId,
          amountUsd: entry.amountUsd,
          orderId: entry.orderId,
          orderChargeId: entry.orderChargeId,
          reversesId: entry.id,
          reversalReason: 'SOURCE_CORRECTED',
          reversalExplanation:
            charge?.supersededAt === null
              ? `Order ${order.orderNumber} moved to another customer`
              : `Order ${order.orderNumber} charges recalculated`,
        },
        context,
        { orderNumber: order.orderNumber, reverses: entry.number },
      );
    }

    for (const charge of charges) {
      if (charge.supersededAt !== null || kept.has(charge.id)) continue;
      await writer.post(
        tx,
        {
          accountType: 'CUSTOMER',
          customerId: order.customerId,
          kind: 'ORDER_CHARGE',
          direction: 'DEBIT',
          transactionDate: order.orderDate,
          currency: 'USD',
          amount: charge.amountUsd,
          unitsPerUsd: new Prisma.Decimal(1),
          amountUsd: charge.amountUsd,
          orderId,
          orderChargeId: charge.id,
        },
        context,
        { orderNumber: order.orderNumber, chargeKind: charge.kind },
      );
    }
  }

  async postOperation(tx: DbClient, operationId: string, context: CommandContext): Promise<void> {
    const operation = await this.operation(tx, operationId);
    for (const account of accountsOf(operation)) {
      await this.deps.writer.post(
        tx,
        {
          ...account,
          ...operationColumns(operation),
          kind: 'OPERATION_EXPENSE',
          direction: 'DEBIT',
          transactionDate: operation.operationDate,
          amount: operation.amountDjf,
          amountUsd: operation.amountUsd,
        },
        context,
        { fileNumber: operation.fileNumber, operationVersion: operation.version },
      );
    }
  }

  async postCorrection(tx: DbClient, operationId: string, context: CommandContext): Promise<void> {
    const operation = await this.operation(tx, operationId);
    const today = dateOnlyToDb(businessToday(this.deps.clock));
    for (const account of accountsOf(operation)) {
      const entries = await tx.ledgerTransaction.findMany({
        where: {
          operationId,
          kind: { in: ['OPERATION_EXPENSE', 'OPERATION_ADJUSTMENT'] },
          ...(account.accountType === 'CUSTOMER'
            ? { customerId: account.customerId }
            : { employeeId: account.employeeId }),
        },
        select: { direction: true, amount: true, amountUsd: true },
      });
      // What the ledger holds for the operation, as a debit (positive).
      let postedUsd = ZERO;
      let postedDjf = ZERO;
      for (const entry of entries) {
        postedUsd = postedUsd.minus(signedUsd(entry.direction, entry.amountUsd));
        postedDjf = postedDjf.minus(signedUsd(entry.direction, entry.amount));
      }
      const differenceUsd = operation.amountUsd.minus(postedUsd);
      const differenceDjf = operation.amountDjf.minus(postedDjf);
      // A change smaller than the USD rounding moves no balance.
      if (differenceUsd.isZero() || differenceDjf.isZero()) continue;
      await this.deps.writer.post(
        tx,
        {
          ...account,
          ...operationColumns(operation),
          kind: 'OPERATION_ADJUSTMENT',
          direction: differenceUsd.isPositive() ? 'DEBIT' : 'CREDIT',
          transactionDate: today < operation.operationDate ? operation.operationDate : today,
          amount: differenceDjf.abs(),
          amountUsd: differenceUsd.abs(),
        },
        context,
        {
          fileNumber: operation.fileNumber,
          operationVersion: operation.version,
          postedUsdBefore: postedUsd.toFixed(4),
        },
      );
    }
  }

  private operation(tx: DbClient, id: string) {
    return tx.operation.findUniqueOrThrow({
      where: { id },
      select: {
        id: true,
        fileNumber: true,
        customerId: true,
        paidByEmployeeId: true,
        orderId: true,
        expenseTypeId: true,
        exchangeRateId: true,
        unitsPerUsd: true,
        amountDjf: true,
        amountUsd: true,
        operationDate: true,
        version: true,
      },
    });
  }
}

type OperationRow = Awaited<ReturnType<LedgerPostingService['operation']>>;

/** The customer, then the Paid-by employee (client: "Balance Adjustments"). */
function accountsOf(operation: OperationRow) {
  return [
    { accountType: 'CUSTOMER' as const, customerId: operation.customerId, employeeId: null },
    { accountType: 'EMPLOYEE' as const, customerId: null, employeeId: operation.paidByEmployeeId },
  ];
}

function operationColumns(operation: OperationRow) {
  return {
    currency: 'DJF' as const,
    unitsPerUsd: operation.unitsPerUsd,
    exchangeRateId: operation.exchangeRateId,
    expenseTypeId: operation.expenseTypeId,
    orderId: operation.orderId,
    operationId: operation.id,
    operationVersion: operation.version,
  };
}
