import type { Readable } from 'node:stream';

import {
  type CreateDepositCommand,
  type CreateExpenseCommand,
  type FinanceOverview,
  type LedgerAccountType,
  type LedgerEntryDetail,
  type LedgerEntrySummary,
  type LedgerListQuery,
  type Page,
  type ReverseLedgerEntryCommand,
  isManualEntryKind,
} from '@lcs/contracts';

import type { CommandContext } from '../../http/auth-context.js';
import type { UploadedFile } from '../../http/multipart.js';
import type { Clock } from '../../lib/clock.js';
import { businessDayStart, businessToday, dateOnlyFromDb, dateOnlyToDb } from '../../lib/dates.js';
import { errors } from '../../lib/errors.js';
import { containsText, isUniqueViolation, lockRow, moneyToString } from '../../lib/persistence.js';
import { type DbClient, Prisma, type PrismaClient } from '../../lib/prisma.js';
import {
  type IdempotencyScope,
  type IdempotencyStore,
  requestFingerprint,
} from '../../platform/idempotency.js';
import type { AuditService } from '../audit/index.js';
import { assertNotInFuture, type ExchangeRateService, pageWindow } from '../master-data/index.js';
import { containerSearch } from '../orders/index.js';
import {
  documentColumns,
  type LedgerAttachmentStore,
  type StoredAttachment,
  validateAttachment,
} from './attachments.js';
import { balanceBefore, balanceOf, totalBalance } from './balances.js';
import { signedUsd, toUsd } from './conversion.js';
import { lockInvoice, refreshInvoicePaid } from './invoice-totals.js';
import {
  DETAIL_INCLUDE,
  type DetailRow,
  rowTypeLabel,
  SUMMARY_INCLUDE,
  toDocument,
  toSummary,
} from './ledger-mapping.js';
import type { LedgerWriter } from './ledger-writer.js';
import { requireRate } from './rates.js';

interface LedgerServiceDeps {
  readonly prisma: PrismaClient;
  readonly audit: AuditService;
  readonly clock: Clock;
  readonly writer: LedgerWriter;
  readonly attachments: LedgerAttachmentStore;
  readonly idempotency: IdempotencyStore;
  readonly exchangeRates: ExchangeRateService;
  /** Per-file upload limit (STORAGE_MAX_UPLOAD_MB). */
  readonly maxUploadBytes: number;
}

export interface PostResult {
  readonly entry: LedgerEntryDetail;
  /** True when an identical earlier request (same Idempotency-Key) posted it. */
  readonly replayed: boolean;
}

export interface DocumentContent {
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly contentType: string;
  readonly stream: Readable;
}

const EARLIEST_DATE = '2000-01-01';
const INVOICE_REQUIRED = 'Attach the PDF invoice. It is required to post the expense';

/**
 * The ledger (spec FIN 01-11, section 5.4; ADR 0009): customer and employee
 * deposits and expenses posted from the finance screens, reversals of manual
 * entries and payments, and the reading side (list, detail with balance
 * before and after, overview cards, documents). Posted entries never change.
 */
export class LedgerService {
  constructor(private readonly deps: LedgerServiceDeps) {}

  async list(query: LedgerListQuery): Promise<Page<LedgerEntrySummary>> {
    const { prisma } = this.deps;
    const where: Prisma.LedgerTransactionWhereInput = {
      ...(query.accountType ? { accountType: query.accountType } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.employeeId ? { employeeId: query.employeeId } : {}),
      ...(query.orderId ? { orderId: query.orderId } : {}),
      ...(query.kind.length > 0 ? { kind: { in: query.kind } } : {}),
      ...(query.currency.length > 0 ? { currency: { in: query.currency } } : {}),
      ...(query.status === 'POSTED' ? { reversedBy: { is: null } } : {}),
      ...(query.status === 'REVERSED' ? { reversedBy: { isNot: null } } : {}),
      ...(query.from || query.to
        ? {
            transactionDate: {
              ...(query.from ? { gte: dateOnlyToDb(query.from) } : {}),
              ...(query.to ? { lt: dateOnlyToDb(query.to) } : {}),
            },
          }
        : {}),
      ...(query.search ? { OR: searchConditions(query.search) } : {}),
    };
    const orderBy: Prisma.LedgerTransactionOrderByWithRelationInput[] =
      query.sort === 'number'
        ? [{ sequence: query.order }]
        : [{ [query.sort]: query.order }, { sequence: query.order }];
    const [rows, total] = await Promise.all([
      prisma.ledgerTransaction.findMany({
        where,
        orderBy,
        include: SUMMARY_INCLUDE,
        ...pageWindow(query),
      }),
      prisma.ledgerTransaction.count({ where }),
    ]);
    return { items: rows.map(toSummary), page: query.page, pageSize: query.pageSize, total };
  }

  async get(id: string): Promise<LedgerEntryDetail> {
    const { prisma } = this.deps;
    const row = await prisma.ledgerTransaction.findUnique({
      where: { id },
      include: DETAIL_INCLUDE,
    });
    if (!row) throw errors.notFound();
    const accountId = row.customerId ?? row.employeeId ?? '';
    const before = await balanceBefore(prisma, row.accountType, accountId, row.sequence);
    const after = new Prisma.Decimal(before).plus(signedUsd(row.direction, row.amountUsd));
    const current = await balanceOf(prisma, row.accountType, accountId);
    return toDetail(row, { before, after: moneyToString(after) }, current);
  }

  async overview(): Promise<FinanceOverview> {
    const { prisma, clock } = this.deps;
    const today = businessToday(clock);
    const month = today.slice(0, 7);
    const [customers, employees, posted] = await Promise.all([
      totalBalance(prisma, 'CUSTOMER'),
      totalBalance(prisma, 'EMPLOYEE'),
      prisma.ledgerTransaction.aggregate({
        where: { kind: { not: 'REVERSAL' }, postedAt: { gte: businessDayStart(`${month}-01`) } },
        _sum: { amountUsd: true },
        _count: true,
      }),
    ]);
    return {
      customerBalancesUsd: customers.totalUsd,
      customerAccounts: customers.accounts,
      employeeBalancesUsd: employees.totalUsd,
      employeeAccounts: employees.accounts,
      postedThisMonthUsd: moneyToString(posted._sum.amountUsd ?? new Prisma.Decimal(0)),
      postedThisMonthCount: posted._count,
      month,
    };
  }

  /** Posts a customer or employee deposit (client "Deposit" menu): a credit to the account. */
  async createDeposit(
    input: CreateDepositCommand,
    uploads: readonly UploadedFile[],
    context: CommandContext,
    idempotencyKey?: string,
  ): Promise<PostResult> {
    this.assertDate(input.transactionDate, 'transactionDate', 'The transaction date');
    const attachment = validateAttachment(uploads, {
      maxFileBytes: this.deps.maxUploadBytes,
      pdfOnly: false,
      required: false,
      requiredMessage: '',
    });
    return this.postManual(
      'finance.deposits.create',
      { ...input, attachment: attachment?.sha256 ?? null },
      attachment,
      context,
      idempotencyKey,
      async (tx) => {
        await assertActiveAccount(tx, input.accountType, input.accountId);
        const rate = await requireRate(
          tx,
          this.deps.exchangeRates,
          input.currency,
          input.transactionDate,
          'transactionDate',
        );
        return {
          ...accountColumns(input.accountType, input.accountId),
          kind: 'DEPOSIT',
          direction: 'CREDIT',
          transactionDate: dateOnlyToDb(input.transactionDate),
          currency: input.currency,
          amount: new Prisma.Decimal(input.amount),
          unitsPerUsd: rate.unitsPerUsd,
          exchangeRateId: rate.exchangeRateId,
          amountUsd: toUsd(input.amount, rate.unitsPerUsd),
          paymentMethod: input.paymentMethod,
          bankReference: input.bankReference ?? null,
          remarks: input.remarks,
        };
      },
    );
  }

  /**
   * Posts a customer or employee expense (client "Customer / Employee
   * Expense"): a debit to the account, with its required PDF invoice.
   */
  async createExpense(
    input: CreateExpenseCommand,
    uploads: readonly UploadedFile[],
    context: CommandContext,
    idempotencyKey?: string,
  ): Promise<PostResult> {
    this.assertDate(input.transactionDate, 'transactionDate', 'The transaction date');
    const attachment = validateAttachment(uploads, {
      maxFileBytes: this.deps.maxUploadBytes,
      pdfOnly: true,
      required: true,
      requiredMessage: INVOICE_REQUIRED,
    });
    const orderId = input.expenseScope === 'ORDER' ? (input.orderId ?? null) : null;
    const operationId = orderId ? (input.operationId ?? null) : null;
    return this.postManual(
      'finance.expenses.create',
      { ...input, orderId, operationId, attachment: attachment?.sha256 ?? null },
      attachment,
      context,
      idempotencyKey,
      async (tx) => {
        await assertActiveAccount(tx, input.accountType, input.accountId);
        await assertActiveExpenseType(tx, input.expenseTypeId);
        if (orderId) await assertExpenseOrder(tx, input, orderId, operationId);
        const rate = await requireRate(
          tx,
          this.deps.exchangeRates,
          input.currency,
          input.transactionDate,
          'transactionDate',
        );
        return {
          ...accountColumns(input.accountType, input.accountId),
          kind: 'EXPENSE',
          direction: 'DEBIT',
          transactionDate: dateOnlyToDb(input.transactionDate),
          currency: input.currency,
          amount: new Prisma.Decimal(input.amount),
          unitsPerUsd: rate.unitsPerUsd,
          exchangeRateId: rate.exchangeRateId,
          amountUsd: toUsd(input.amount, rate.unitsPerUsd),
          paymentMethod: input.paymentMethod,
          bankReference: input.bankReference ?? null,
          remarks: input.reason,
          expenseScope: input.expenseScope,
          expenseTypeId: input.expenseTypeId,
          orderId,
          operationId,
        };
      },
    );
  }

  /**
   * Reverses a posted deposit, expense or invoice payment (spec FIN 08; ADR
   * 0009): a new entry in the opposite direction that copies the original's
   * account, amounts, rate and references. Both stay visible. Reversing a
   * payment recalculates its invoice in the same transaction.
   */
  async reverse(
    id: string,
    input: ReverseLedgerEntryCommand,
    uploads: readonly UploadedFile[],
    context: CommandContext,
  ): Promise<LedgerEntryDetail> {
    const { prisma, attachments, writer, audit } = this.deps;
    this.assertDate(input.reversalDate, 'reversalDate', 'The reversal date');
    const attachment = validateAttachment(uploads, {
      maxFileBytes: this.deps.maxUploadBytes,
      pdfOnly: false,
      required: false,
      requiredMessage: '',
    });
    const stored = await attachments.put(attachment);
    try {
      await prisma.$transaction(async (tx) => {
        // An order's expense may be invoiced: the order is locked, as when issuing,
        // so an invoice and a reversal cannot both go through (ADR 0015).
        const billable = await tx.ledgerTransaction.findUnique({
          where: { id },
          select: { kind: true, customerId: true, orderId: true },
        });
        if (billable?.kind === 'EXPENSE' && billable.customerId && billable.orderId) {
          await lockRow(tx, 'orders', billable.orderId, 'update');
        }
        // Entries never change, so they are not locked: the unique reverses_id
        // index lets only one of two concurrent reversals commit.
        const original = await tx.ledgerTransaction.findUnique({
          where: { id },
          include: DETAIL_INCLUDE,
        });
        if (!original) throw errors.notFound();
        const refusal = reversalRefusal(original);
        if (refusal) throw errors.conflict(refusal);
        if (input.confirmation !== original.number) {
          throw errors.validation({
            confirmation: `Type ${original.number} to confirm the reversal`,
          });
        }
        const originalDate = dateOnlyFromDb(original.transactionDate);
        if (input.reversalDate < originalDate) {
          throw errors.validation({
            reversalDate: 'The reversal date cannot be before the transaction date',
          });
        }

        const invoice = original.payment
          ? await lockInvoice(tx, original.payment.invoice.id)
          : undefined;
        const reversal = await writer.post(
          tx,
          {
            accountType: original.accountType,
            customerId: original.customerId,
            employeeId: original.employeeId,
            kind: 'REVERSAL',
            direction: original.direction === 'CREDIT' ? 'DEBIT' : 'CREDIT',
            transactionDate: dateOnlyToDb(input.reversalDate),
            currency: original.currency,
            amount: original.amount,
            unitsPerUsd: original.unitsPerUsd,
            exchangeRateId: original.exchangeRateId,
            amountUsd: original.amountUsd,
            expenseScope: original.expenseScope,
            expenseTypeId: original.expenseTypeId,
            orderId: original.orderId,
            operationId: original.operationId,
            operationVersion: original.operationVersion,
            orderChargeId: original.orderChargeId,
            reversesId: original.id,
            reversalReason: input.reason,
            reversalExplanation: input.explanation,
          },
          context,
          { reverses: original.number },
        );
        if (stored) {
          await tx.ledgerDocument.create({
            data: {
              ledgerTransactionId: reversal.id,
              ...documentColumns(stored, context.actor.id),
            },
          });
        }
        await audit.record(
          {
            action: 'ledger.reversed',
            entityType: 'ledger-transaction',
            entityId: original.id,
            actor: context.actor,
            request: context.request,
            metadata: {
              number: original.number,
              type: rowTypeLabel(original),
              reversal: reversal.number,
              reason: input.reason,
              explanation: input.explanation,
              reversalDate: input.reversalDate,
              amountUsd: moneyToString(original.amountUsd),
            },
          },
          tx,
        );
        if (invoice && original.payment) {
          const result = await refreshInvoicePaid(tx, invoice);
          await audit.record(
            {
              action: 'invoice.payment.reversed',
              entityType: 'invoice',
              entityId: invoice.id,
              actor: context.actor,
              request: context.request,
              changes: {
                paidUsd: {
                  from: moneyToString(invoice.paidUsd),
                  to: moneyToString(result.paidUsd),
                },
                status: { from: invoice.status, to: result.status },
              },
              metadata: {
                number: invoice.number,
                payment: original.payment.number,
                reversal: reversal.number,
                reason: input.reason,
              },
            },
            tx,
          );
        }
      });
    } catch (error) {
      await attachments.discard(stored);
      if (isUniqueViolation(error)) {
        throw errors.conflict('This transaction was reversed at the same time. Reload it');
      }
      throw error;
    }
    return this.get(id);
  }

  /** The supporting document of an entry, for download. */
  async openDocument(id: string): Promise<DocumentContent> {
    const document = await this.deps.prisma.ledgerDocument.findUnique({
      where: { ledgerTransactionId: id },
      select: { fileName: true, sizeBytes: true, contentType: true, storageKey: true },
    });
    if (!document) throw errors.notFound();
    const stream = await this.deps.attachments.open(document.storageKey);
    return {
      fileName: document.fileName,
      sizeBytes: document.sizeBytes,
      contentType: document.contentType,
      stream,
    };
  }

  private assertDate(value: string, field: string, subject: string): void {
    assertNotInFuture(this.deps.clock, value, field, `${subject} cannot be in the future`);
    if (value < EARLIEST_DATE) {
      throw errors.validation({ [field]: `${subject} cannot be before 2000` });
    }
  }

  /**
   * One manual posting: the attachment is stored before the transaction (and
   * removed if it fails); the entry, its document and the idempotency key
   * are written together (spec 7.5).
   */
  private async postManual(
    scopeName: string,
    fingerprintContent: unknown,
    attachment: Parameters<LedgerAttachmentStore['put']>[0],
    context: CommandContext,
    idempotencyKey: string | undefined,
    build: (tx: DbClient) => Promise<Parameters<LedgerWriter['post']>[1]>,
  ): Promise<PostResult> {
    const { prisma, idempotency, attachments, writer } = this.deps;
    const scope: IdempotencyScope | undefined = idempotencyKey
      ? { userId: context.actor.id, scope: scopeName, key: idempotencyKey }
      : undefined;
    const fingerprint = requestFingerprint(fingerprintContent);
    if (scope) {
      const earlier = await idempotency.replay(scope, fingerprint);
      if (earlier !== undefined) return { entry: await this.get(earlier), replayed: true };
    }
    let stored: StoredAttachment | undefined;
    let id: string;
    try {
      stored = await attachments.put(attachment);
      id = await prisma.$transaction(async (tx) => {
        const posting = await build(tx);
        const entry = await writer.post(tx, posting, context);
        if (stored) {
          await tx.ledgerDocument.create({
            data: { ledgerTransactionId: entry.id, ...documentColumns(stored, context.actor.id) },
          });
        }
        if (scope) await idempotency.record(tx, scope, fingerprint, entry.id);
        return entry.id;
      });
    } catch (error) {
      await attachments.discard(stored);
      if (scope && isUniqueViolation(error)) {
        const earlier = await idempotency.replay(scope, fingerprint);
        if (earlier !== undefined) return { entry: await this.get(earlier), replayed: true };
      }
      throw error;
    }
    return { entry: await this.get(id), replayed: false };
  }
}

/** Why an entry cannot be reversed now, or null (ADR 0009: manual entries and payments only). */
export function reversalRefusal(row: {
  readonly kind: DetailRow['kind'];
  readonly reversedBy: { readonly number: string } | null;
  readonly order: { readonly orderNumber: string } | null;
  readonly operation: { readonly fileNumber: string } | null;
  readonly invoiceLines: readonly { readonly invoice: { readonly number: string } }[];
}): string | null {
  if (row.kind === 'REVERSAL') return 'A reversal is final and cannot be reversed';
  if (row.reversedBy) return `This transaction is already reversed by ${row.reversedBy.number}`;
  if (row.kind === 'ORDER_CHARGE') {
    return `Order charges follow their order. Edit order ${row.order?.orderNumber ?? ''} to change them`.trim();
  }
  if (!isManualEntryKind(row.kind)) {
    return `Operation entries follow their operation. Correct operation ${row.operation?.fileNumber ?? ''} to change them`.trim();
  }
  const invoice = row.invoiceLines[0]?.invoice.number;
  if (invoice) {
    return `This expense is on invoice ${invoice}. Cancel the invoice before reversing the expense`;
  }
  return null;
}

function toDetail(
  row: DetailRow,
  balance: { readonly before: string; readonly after: string },
  accountBalanceUsd: string,
): LedgerEntryDetail {
  const refusal = reversalRefusal(row);
  return {
    ...toSummary(row),
    paymentMethod: row.paymentMethod,
    bankReference: row.bankReference,
    remarks: row.remarks,
    expenseScope: row.expenseScope,
    expenseType: row.expenseType,
    order: row.order,
    operation: row.operation ? { ...row.operation, version: row.operationVersion } : null,
    orderCharge: row.orderCharge
      ? {
          kind: row.orderCharge.kind,
          quantity: row.orderCharge.quantity.toFixed(4),
          rateUsd: moneyToString(row.orderCharge.rateUsd),
        }
      : null,
    rate: {
      exchangeRateId: row.exchangeRateId,
      unitsPerUsd: row.unitsPerUsd.toFixed(8),
      effectiveDate: row.exchangeRate ? dateOnlyFromDb(row.exchangeRate.effectiveDate) : null,
      recordedBy: row.exchangeRate?.recordedBy.displayName ?? null,
    },
    balance,
    document: toDocument(row.document),
    reverses: row.reverses
      ? {
          id: row.reverses.id,
          number: row.reverses.number,
          typeLabel: rowTypeLabel({ ...row, kind: row.reverses.kind, reverses: null }),
        }
      : null,
    reversal: row.reversedBy
      ? {
          id: row.reversedBy.id,
          number: row.reversedBy.number,
          reason: row.reversedBy.reversalReason ?? 'OTHER',
          explanation: row.reversedBy.reversalExplanation ?? '',
          transactionDate: dateOnlyFromDb(row.reversedBy.transactionDate),
          postedAt: row.reversedBy.postedAt.toISOString(),
          postedBy: row.reversedBy.postedBy,
        }
      : null,
    reversalReason: row.reversalReason,
    reversalExplanation: row.reversalExplanation,
    invoicePayment: row.payment
      ? {
          id: row.payment.id,
          number: row.payment.number,
          invoiceId: row.payment.invoice.id,
          invoiceNumber: row.payment.invoice.number,
        }
      : null,
    reversible: refusal === null,
    notReversibleReason: refusal,
    accountBalanceUsd,
  };
}

function searchConditions(search: string): Prisma.LedgerTransactionWhereInput[] {
  const text = containsText(search);
  return [
    { number: text },
    { customer: { is: { companyName: text } } },
    { customer: { is: { customerName: text } } },
    { customer: { is: { code: text } } },
    { employee: { is: { fullName: text } } },
    { employee: { is: { code: text } } },
    { bankReference: text },
    { remarks: text },
    { order: { is: { orderNumber: text } } },
    { order: { is: { containers: { some: containerSearch(search) } } } },
    { operation: { is: { fileNumber: text } } },
  ];
}

export function accountColumns(accountType: LedgerAccountType, accountId: string) {
  return accountType === 'CUSTOMER'
    ? { accountType, customerId: accountId, employeeId: null }
    : { accountType, customerId: null, employeeId: accountId };
}

/** Manual entries need an active account (ADR 0009); its row is locked FOR SHARE until commit. */
export async function assertActiveAccount(
  tx: DbClient,
  accountType: LedgerAccountType,
  accountId: string,
  field = 'accountId',
): Promise<void> {
  const row = await lockRow(
    tx,
    accountType === 'CUSTOMER' ? 'customers' : 'employees',
    accountId,
    'share',
  );
  const noun = accountType === 'CUSTOMER' ? 'customer' : 'employee';
  if (!row) throw errors.validation({ [field]: `Select an existing ${noun}` });
  if (row.archivedAt !== null) {
    throw errors.validation({ [field]: `This ${noun} is archived. Select an active ${noun}` });
  }
}

async function assertActiveExpenseType(tx: DbClient, id: string): Promise<void> {
  const row = await lockRow(tx, 'expense_types', id, 'share');
  if (!row) throw errors.validation({ expenseTypeId: 'Select an existing expense type' });
  if (row.archivedAt !== null) {
    throw errors.validation({
      expenseTypeId: 'This expense type is archived. Select an active expense type',
    });
  }
}

/** A customer's order-related expense names an order of that customer; an operation belongs to it. */
async function assertExpenseOrder(
  tx: DbClient,
  input: CreateExpenseCommand,
  orderId: string,
  operationId: string | null,
): Promise<void> {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    select: { customerId: true, orderNumber: true },
  });
  if (!order) throw errors.validation({ orderId: 'Select an existing order' });
  if (input.accountType === 'CUSTOMER' && order.customerId !== input.accountId) {
    throw errors.validation({
      orderId: `Order ${order.orderNumber} belongs to another customer`,
    });
  }
  if (operationId) {
    const operation = await tx.operation.findUnique({
      where: { id: operationId },
      select: { orderId: true },
    });
    if (operation?.orderId !== orderId) {
      throw errors.validation({ operationId: `Select an operation of order ${order.orderNumber}` });
    }
  }
}
