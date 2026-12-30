import {
  type CancelInvoiceCommand,
  type CreateInvoiceCommand,
  formatInvoiceNumber,
  formatPaymentNumber,
  INVOICE_LINE_SOURCES,
  type InvoiceDetail,
  type InvoiceDraft,
  type InvoiceLineSource,
  type InvoiceListQuery,
  type InvoiceOverview,
  invoiceRemainder,
  type InvoiceSummary,
  lineAmount,
  type Page,
  type RecordPaymentCommand,
} from '@lcs/contracts';

import type { CommandContext } from '../../http/auth-context.js';
import type { UploadedFile } from '../../http/multipart.js';
import type { Clock } from '../../lib/clock.js';
import { businessToday, dateOnlyFromDb, dateOnlyToDb } from '../../lib/dates.js';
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
import { toUsd } from './conversion.js';
import { allocateSequence } from './finance-numbers.js';
import { ORDER_OPTION_SELECT, toOrderOption } from './finance-lookups.service.js';
import { lockInvoice, refreshInvoicePaid } from './invoice-totals.js';
import { INVOICE_FALLBACK_BRAND, renderInvoicePdf } from './invoice-pdf.js';
import { assertActiveAccount } from './ledger.service.js';
import { toDocument } from './ledger-mapping.js';
import type { LedgerWriter } from './ledger-writer.js';
import { billedCosts, chargeSource, orderCosts, toDraftLine } from './order-costs.js';
import { requireRate } from './rates.js';

interface InvoiceServiceDeps {
  readonly prisma: PrismaClient;
  readonly audit: AuditService;
  readonly clock: Clock;
  readonly writer: LedgerWriter;
  readonly attachments: LedgerAttachmentStore;
  readonly idempotency: IdempotencyStore;
  readonly exchangeRates: ExchangeRateService;
  readonly maxUploadBytes: number;
}

export interface IssueResult {
  readonly invoice: InvoiceDetail;
  readonly replayed: boolean;
}

export interface InvoicePdf {
  readonly content: Buffer;
  readonly fileName: string;
}

const EARLIEST_DATE = '2000-01-01';
const ZERO = new Prisma.Decimal(0);
const USER_SELECT = { select: { id: true, displayName: true } } as const;

const SUMMARY_INCLUDE = {
  customer: { select: { id: true, code: true, companyName: true } },
  order: { select: { id: true, orderNumber: true } },
  createdBy: USER_SELECT,
} as const satisfies Prisma.InvoiceInclude;

type SummaryRow = Prisma.InvoiceGetPayload<{ include: typeof SUMMARY_INCLUDE }>;

const DETAIL_INCLUDE = {
  ...SUMMARY_INCLUDE,
  cancelledBy: USER_SELECT,
  lines: {
    orderBy: { lineNumber: 'asc' },
    include: {
      orderCharge: { select: { kind: true } },
      operation: { select: { id: true, fileNumber: true } },
      ledgerTransaction: { select: { id: true, number: true } },
    },
  },
  payments: {
    orderBy: { sequence: 'asc' },
    include: {
      recordedBy: USER_SELECT,
      ledgerTransaction: {
        select: {
          id: true,
          number: true,
          transactionDate: true,
          paymentMethod: true,
          bankReference: true,
          remarks: true,
          currency: true,
          amount: true,
          unitsPerUsd: true,
          amountUsd: true,
          reversedBy: { select: { id: true } },
          document: true,
        },
      },
    },
  },
} as const satisfies Prisma.InvoiceInclude;

type DetailRow = Prisma.InvoiceGetPayload<{ include: typeof DETAIL_INCLUDE }>;

/**
 * Internal invoices and their payments (spec FIN 06, FIN 07; ADR 0009). An
 * invoice is a billing document in USD, issued at once (no drafts); issuing
 * changes no balance. A payment is posted as a credit to the customer's
 * ledger and may exceed what is outstanding (the excess stays as credit). An
 * invoice without posted payments can be cancelled; nothing is deleted.
 */
export class InvoiceService {
  constructor(private readonly deps: InvoiceServiceDeps) {}

  async list(query: InvoiceListQuery): Promise<Page<InvoiceSummary>> {
    const { prisma } = this.deps;
    const where: Prisma.InvoiceWhereInput = {
      ...(query.status.length > 0 ? { status: { in: query.status } } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.orderId ? { orderId: query.orderId } : {}),
      ...(query.from || query.to
        ? {
            issueDate: {
              ...(query.from ? { gte: dateOnlyToDb(query.from) } : {}),
              ...(query.to ? { lt: dateOnlyToDb(query.to) } : {}),
            },
          }
        : {}),
      ...(query.search ? { OR: searchConditions(query.search) } : {}),
    };
    const orderBy: Prisma.InvoiceOrderByWithRelationInput[] =
      query.sort === 'number'
        ? [{ sequence: query.order }]
        : [{ [query.sort]: query.order }, { sequence: query.order }];
    const [rows, total] = await Promise.all([
      prisma.invoice.findMany({ where, orderBy, include: SUMMARY_INCLUDE, ...pageWindow(query) }),
      prisma.invoice.count({ where }),
    ]);
    return { items: rows.map(toSummary), page: query.page, pageSize: query.pageSize, total };
  }

  async get(id: string): Promise<InvoiceDetail> {
    const row = await this.deps.prisma.invoice.findUnique({
      where: { id },
      include: DETAIL_INCLUDE,
    });
    if (!row) throw errors.notFound();
    return toDetail(row);
  }

  async overview(): Promise<InvoiceOverview> {
    const { prisma, clock } = this.deps;
    const month = businessToday(clock).slice(0, 7);
    const [issued, open, paid] = await Promise.all([
      prisma.invoice.aggregate({
        where: { status: { not: 'CANCELLED' } },
        _sum: { totalUsd: true },
        _count: true,
      }),
      prisma.invoice.aggregate({
        where: { status: { in: ['ISSUED', 'PARTIALLY_PAID'] } },
        _sum: { totalUsd: true, paidUsd: true },
        _count: true,
      }),
      prisma.ledgerTransaction.aggregate({
        where: {
          kind: 'INVOICE_PAYMENT',
          reversedBy: { is: null },
          transactionDate: { gte: dateOnlyToDb(`${month}-01`) },
        },
        _sum: { amountUsd: true },
      }),
    ]);
    const outstanding = (open._sum.totalUsd ?? ZERO).minus(open._sum.paidUsd ?? ZERO);
    return {
      issuedCount: issued._count,
      issuedTotalUsd: moneyToString(issued._sum.totalUsd ?? ZERO),
      outstandingUsd: moneyToString(outstanding),
      outstandingCount: open._count,
      paidThisMonthUsd: moneyToString(paid._sum.amountUsd ?? ZERO),
      month,
    };
  }

  /**
   * What an order's customer owes and is not invoiced yet, line by line (ADR
   * 0015), the costs already invoiced with what changed since, and the
   * order's invoices that are not cancelled.
   */
  async draft(orderId: string): Promise<InvoiceDraft> {
    const { prisma } = this.deps;
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: {
        ...ORDER_OPTION_SELECT,
        invoices: {
          where: { status: { not: 'CANCELLED' } },
          orderBy: { sequence: 'asc' },
          select: { id: true, number: true, status: true, totalUsd: true },
        },
      },
    });
    if (!order) throw errors.notFound();
    const costs = await orderCosts(prisma, { id: order.id, customerId: order.customer.id });
    return {
      order: toOrderOption(order),
      lines: costs.open.map(toDraftLine),
      alreadyInvoiced: [...costs.invoiced],
      existingInvoices: order.invoices.map((invoice) => ({
        id: invoice.id,
        number: invoice.number,
        status: invoice.status,
        totalUsd: moneyToString(invoice.totalUsd),
      })),
    };
  }

  /** Issues an internal invoice (ADR 0009: no drafts; the number is allocated now). */
  async create(
    input: CreateInvoiceCommand,
    context: CommandContext,
    idempotencyKey?: string,
  ): Promise<IssueResult> {
    const { prisma, audit, idempotency } = this.deps;
    this.assertDate(input.issueDate, 'issueDate', 'The issue date');
    const typed = input.lines.map((line, index) => ({
      lineNumber: index + 1,
      description: line.description,
      quantity: new Prisma.Decimal(line.quantity),
      unitPriceUsd: new Prisma.Decimal(line.unitPriceUsd),
      amountUsd: new Prisma.Decimal(lineAmount(line.quantity, line.unitPriceUsd)),
    }));
    const totalUsd = typed.reduce((total, line) => total.plus(line.amountUsd), ZERO);
    if (!totalUsd.greaterThan(0)) {
      throw errors.validation({ lines: 'The invoice total must be greater than zero' });
    }

    const scope: IdempotencyScope | undefined = idempotencyKey
      ? { userId: context.actor.id, scope: 'invoices.create', key: idempotencyKey }
      : undefined;
    const fingerprint = requestFingerprint(input);
    if (scope) {
      const earlier = await idempotency.replay(scope, fingerprint);
      if (earlier !== undefined) return { invoice: await this.get(earlier), replayed: true };
    }

    let id: string;
    try {
      id = await prisma.$transaction(async (tx) => {
        const orderId = input.orderId ?? null;
        // The order first, as an order update does.
        const order = orderId ? await lockInvoiceOrder(tx, input.customerId, orderId) : null;
        await assertActiveAccount(tx, 'CUSTOMER', input.customerId, 'customerId');
        const costs = await billedCosts(tx, order, input.lines);
        // A cost's amount was checked against the ledger; how it was paid is copied
        // now, so a later correction does not change the invoice.
        const lines = typed.map((line, index) => {
          const cost = costs[index];
          return {
            ...line,
            orderChargeId: cost?.orderChargeId ?? null,
            operationId: cost?.operation?.id ?? null,
            ledgerTransactionId: cost?.ledgerEntry?.id ?? null,
            supplierReference: cost?.supplierReference ?? null,
            costQuantity: cost?.costQuantity ?? null,
            unitCostDjf: cost?.unitCostDjf ?? null,
          };
        });

        const sequence = await allocateSequence(tx, 'INVOICE');
        const number = formatInvoiceNumber(sequence);
        const invoice = await tx.invoice.create({
          data: {
            number,
            sequence,
            customerId: input.customerId,
            orderId,
            issueDate: dateOnlyToDb(input.issueDate),
            notes: input.notes ?? null,
            totalUsd,
            createdByUserId: context.actor.id,
            lines: { create: lines },
          },
        });
        if (scope) await idempotency.record(tx, scope, fingerprint, invoice.id);
        await audit.record(
          {
            action: 'invoice.issued',
            entityType: 'invoice',
            entityId: invoice.id,
            actor: context.actor,
            request: context.request,
            metadata: {
              number,
              customerId: input.customerId,
              orderId,
              issueDate: input.issueDate,
              totalUsd: moneyToString(totalUsd),
              lines: lines.map((line) => ({
                description: line.description,
                quantity: line.quantity.toFixed(),
                unitPriceUsd: moneyToString(line.unitPriceUsd),
                amountUsd: moneyToString(line.amountUsd),
              })),
            },
          },
          tx,
        );
        return invoice.id;
      });
    } catch (error) {
      if (scope && isUniqueViolation(error)) {
        const earlier = await idempotency.replay(scope, fingerprint);
        if (earlier !== undefined) return { invoice: await this.get(earlier), replayed: true };
      }
      throw error;
    }
    return { invoice: await this.get(id), replayed: false };
  }

  /** Cancels an invoice without posted payments (ADR 0009); final. */
  async cancel(
    id: string,
    input: CancelInvoiceCommand,
    context: CommandContext,
  ): Promise<InvoiceDetail> {
    const { prisma, audit, clock } = this.deps;
    await prisma.$transaction(async (tx) => {
      const invoice = await lockInvoice(tx, id);
      if (invoice.version !== input.version) throw errors.versionConflict();
      if (invoice.status === 'CANCELLED')
        throw errors.conflict('This invoice is already cancelled');
      if (!invoice.paidUsd.isZero()) {
        throw errors.conflict(
          'This invoice has posted payments. Reverse its payments before cancelling it',
        );
      }
      if (input.confirmation !== invoice.number) {
        throw errors.validation({ confirmation: `Type ${invoice.number} to confirm` });
      }
      await tx.invoice.update({
        where: { id, version: invoice.version },
        data: {
          status: 'CANCELLED',
          cancelledAt: clock.now(),
          cancelledByUserId: context.actor.id,
          cancellationReason: input.reason,
          version: { increment: 1 },
        },
      });
      await audit.record(
        {
          action: 'invoice.cancelled',
          entityType: 'invoice',
          entityId: id,
          actor: context.actor,
          request: context.request,
          changes: { status: { from: invoice.status, to: 'CANCELLED' } },
          metadata: { number: invoice.number, reason: input.reason },
        },
        tx,
      );
    });
    return this.get(id);
  }

  /**
   * Records a payment (spec FIN 07; ADR 0009): an INVOICE_PAYMENT credit to
   * the customer's ledger in its currency with the rate snapshot, numbered
   * PMT-, and the invoice's paid amount and status in the same transaction.
   */
  async recordPayment(
    invoiceId: string,
    input: RecordPaymentCommand,
    uploads: readonly UploadedFile[],
    context: CommandContext,
    idempotencyKey?: string,
  ): Promise<IssueResult> {
    const { prisma, audit, attachments, writer, idempotency } = this.deps;
    this.assertDate(input.paymentDate, 'paymentDate', 'The payment date');
    const attachment = validateAttachment(uploads, {
      maxFileBytes: this.deps.maxUploadBytes,
      pdfOnly: false,
      required: false,
      requiredMessage: '',
    });
    const scope: IdempotencyScope | undefined = idempotencyKey
      ? { userId: context.actor.id, scope: 'invoices.payments.create', key: idempotencyKey }
      : undefined;
    const fingerprint = requestFingerprint({
      invoiceId,
      ...input,
      attachment: attachment?.sha256 ?? null,
    });
    if (scope) {
      const earlier = await idempotency.replay(scope, fingerprint);
      if (earlier !== undefined) return { invoice: await this.get(invoiceId), replayed: true };
    }

    let stored: StoredAttachment | undefined;
    try {
      stored = await attachments.put(attachment);
      await prisma.$transaction(async (tx) => {
        const invoice = await lockInvoice(tx, invoiceId);
        if (invoice.status === 'CANCELLED') {
          throw errors.conflict('A cancelled invoice takes no payments');
        }
        if (invoice.status === 'PAID') {
          throw errors.conflict(
            'This invoice is paid in full. Post further funds as a customer deposit',
          );
        }
        if (input.paymentDate < dateOnlyFromDb(invoice.issueDate)) {
          throw errors.validation({
            paymentDate: 'The payment date cannot be before the invoice date',
          });
        }
        const rate = await requireRate(
          tx,
          this.deps.exchangeRates,
          input.currency,
          input.paymentDate,
          'paymentDate',
        );
        const entry = await writer.post(
          tx,
          {
            accountType: 'CUSTOMER',
            customerId: invoice.customerId,
            kind: 'INVOICE_PAYMENT',
            direction: 'CREDIT',
            transactionDate: dateOnlyToDb(input.paymentDate),
            currency: input.currency,
            amount: new Prisma.Decimal(input.amount),
            unitsPerUsd: rate.unitsPerUsd,
            exchangeRateId: rate.exchangeRateId,
            amountUsd: toUsd(input.amount, rate.unitsPerUsd),
            paymentMethod: input.paymentMethod,
            bankReference: input.bankReference ?? null,
            remarks: input.remarks ?? null,
          },
          context,
          { invoice: invoice.number },
        );
        if (stored) {
          await tx.ledgerDocument.create({
            data: { ledgerTransactionId: entry.id, ...documentColumns(stored, context.actor.id) },
          });
        }
        const sequence = await allocateSequence(tx, 'PAYMENT');
        const payment = await tx.invoicePayment.create({
          data: {
            number: formatPaymentNumber(sequence),
            sequence,
            invoiceId,
            ledgerTransactionId: entry.id,
            recordedByUserId: context.actor.id,
          },
        });
        const result = await refreshInvoicePaid(tx, invoice);
        if (scope) await idempotency.record(tx, scope, fingerprint, payment.id);
        await audit.record(
          {
            action: 'invoice.payment.recorded',
            entityType: 'invoice',
            entityId: invoiceId,
            actor: context.actor,
            request: context.request,
            changes: {
              paidUsd: { from: moneyToString(invoice.paidUsd), to: moneyToString(result.paidUsd) },
              status: { from: invoice.status, to: result.status },
            },
            metadata: {
              number: invoice.number,
              payment: payment.number,
              ledgerEntry: entry.number,
              currency: input.currency,
              amount: input.amount,
              amountUsd: toUsd(input.amount, rate.unitsPerUsd).toFixed(4),
            },
          },
          tx,
        );
      });
    } catch (error) {
      await attachments.discard(stored);
      if (scope && isUniqueViolation(error)) {
        const earlier = await idempotency.replay(scope, fingerprint);
        if (earlier !== undefined) return { invoice: await this.get(invoiceId), replayed: true };
      }
      throw error;
    }
    return { invoice: await this.get(invoiceId), replayed: false };
  }

  /** The invoice as a PDF, rendered from its stored data (REP 03); the download is audited. */
  async pdf(id: string, context: CommandContext): Promise<InvoicePdf> {
    const { prisma, audit } = this.deps;
    const [row, profile, bank] = await Promise.all([
      prisma.invoice.findUnique({
        where: { id },
        include: {
          ...DETAIL_INCLUDE,
          customer: {
            select: {
              id: true,
              code: true,
              companyName: true,
              customerName: true,
              tin: true,
              address: true,
            },
          },
        },
      }),
      prisma.companyProfile.findFirst(),
      prisma.companyBankAccount.findFirst({ where: { isPrimary: true, archivedAt: null } }),
    ]);
    if (!row) throw errors.notFound();
    const detail = toDetail(row);
    const content = await renderInvoicePdf({
      number: row.number,
      issueDate: detail.issueDate,
      status: row.status,
      company: {
        name: profile?.name ?? INVOICE_FALLBACK_BRAND,
        address: profile?.address ?? null,
        telephone: profile?.telephone ?? null,
        email: profile?.email ?? null,
        tin: profile?.tin ?? null,
        bank: bank
          ? {
              bankName: bank.bankName,
              accountName: bank.accountName,
              accountNumber: bank.accountNumber,
              currency: bank.currency,
              swiftCode: bank.swiftCode,
            }
          : null,
      },
      customer: row.customer,
      orderNumber: row.order?.orderNumber ?? null,
      notes: row.notes,
      lines: detail.lines,
      totalUsd: detail.totalUsd,
      paidUsd: detail.paidUsd,
      outstandingUsd: detail.outstandingUsd,
      creditUsd: detail.creditUsd,
      payments: detail.payments
        .filter((payment) => payment.status === 'POSTED')
        .map((payment) => ({
          number: payment.number,
          paymentDate: payment.paymentDate,
          paymentMethod: payment.paymentMethod,
          amountUsd: payment.amountUsd,
        })),
      createdAt: row.createdAt,
    });
    await audit.record({
      action: 'invoice.pdf.generated',
      entityType: 'invoice',
      entityId: id,
      actor: context.actor,
      request: context.request,
      metadata: { number: row.number, status: row.status },
    });
    return { content, fileName: `${row.number}.pdf` };
  }

  private assertDate(value: string, field: string, subject: string): void {
    assertNotInFuture(this.deps.clock, value, field, `${subject} cannot be in the future`);
    if (value < EARLIEST_DATE) {
      throw errors.validation({ [field]: `${subject} cannot be before 2000` });
    }
  }
}

/** Locks the order (ADR 0015) and checks that it is the customer's. */
async function lockInvoiceOrder(
  tx: DbClient,
  customerId: string,
  orderId: string,
): Promise<{ readonly id: string; readonly customerId: string }> {
  if (!(await lockRow(tx, 'orders', orderId, 'update'))) {
    throw errors.validation({ orderId: 'Select an existing order' });
  }
  const order = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { id: true, customerId: true, orderNumber: true },
  });
  if (order.customerId !== customerId) {
    throw errors.validation({ orderId: `Order ${order.orderNumber} belongs to another customer` });
  }
  return order;
}

function searchConditions(search: string): Prisma.InvoiceWhereInput[] {
  const text = containsText(search);
  return [
    { number: text },
    { customer: { is: { companyName: text } } },
    { customer: { is: { code: text } } },
    { order: { is: { orderNumber: text } } },
    { order: { is: { containers: { some: containerSearch(search) } } } },
  ];
}

/** Outstanding and credit at cent precision (a sub-cent remainder is neither). */
function amounts(totalUsd: Prisma.Decimal, paidUsd: Prisma.Decimal) {
  const difference = new Prisma.Decimal(invoiceRemainder(totalUsd.toFixed(4), paidUsd.toFixed(4)));
  return {
    totalUsd: moneyToString(totalUsd),
    paidUsd: moneyToString(paidUsd),
    outstandingUsd: moneyToString(difference.isPositive() ? difference : ZERO),
    creditUsd: moneyToString(difference.isNegative() ? difference.negated() : ZERO),
  };
}

function toSummary(row: SummaryRow): InvoiceSummary {
  const outstanding =
    row.status === 'CANCELLED'
      ? { ...amounts(row.totalUsd, row.paidUsd), outstandingUsd: moneyToString(ZERO) }
      : amounts(row.totalUsd, row.paidUsd);
  return {
    id: row.id,
    number: row.number,
    customer: row.customer,
    order: row.order,
    issueDate: dateOnlyFromDb(row.issueDate),
    ...outstanding,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
  };
}

function lineSource(line: DetailRow['lines'][number]): InvoiceLineSource {
  if (line.orderCharge) return chargeSource(line.orderCharge.kind);
  if (line.operation) return 'OPERATION';
  if (line.ledgerTransaction) return 'EXPENSE';
  return 'OTHER';
}

function toDetail(row: DetailRow): InvoiceDetail {
  const lines = row.lines.map((line) => ({
    lineNumber: line.lineNumber,
    description: line.description,
    quantity: line.quantity.toFixed(4),
    unitPriceUsd: moneyToString(line.unitPriceUsd),
    amountUsd: moneyToString(line.amountUsd),
    source: lineSource(line),
    supplierReference: line.supplierReference,
    costQuantity: line.costQuantity?.toFixed(4) ?? null,
    unitCostDjf: line.unitCostDjf ? moneyToString(line.unitCostDjf) : null,
    orderChargeId: line.orderChargeId,
    operation: line.operation,
    ledgerEntry: line.ledgerTransaction,
  }));
  const bySource = new Map<InvoiceLineSource, Prisma.Decimal>();
  for (const line of row.lines) {
    const source = lineSource(line);
    bySource.set(source, (bySource.get(source) ?? ZERO).plus(line.amountUsd));
  }
  return {
    ...toSummary(row),
    notes: row.notes,
    lines,
    costSummary: INVOICE_LINE_SOURCES.flatMap((source) => {
      const amount = bySource.get(source);
      return amount ? [{ source, amountUsd: moneyToString(amount) }] : [];
    }),
    payments: row.payments.map((payment) => {
      const entry = payment.ledgerTransaction;
      return {
        id: payment.id,
        number: payment.number,
        paymentDate: dateOnlyFromDb(entry.transactionDate),
        paymentMethod: entry.paymentMethod ?? 'CASH',
        bankReference: entry.bankReference,
        remarks: entry.remarks,
        currency: entry.currency,
        amount: moneyToString(entry.amount),
        unitsPerUsd: entry.unitsPerUsd.toFixed(8),
        amountUsd: moneyToString(entry.amountUsd),
        status: entry.reversedBy ? 'REVERSED' : 'POSTED',
        ledgerEntry: { id: entry.id, number: entry.number },
        receipt: toDocument(entry.document),
        recordedAt: payment.createdAt.toISOString(),
        recordedBy: payment.recordedBy,
      };
    }),
    cancellation:
      row.cancelledAt && row.cancelledBy && row.cancellationReason
        ? {
            cancelledAt: row.cancelledAt.toISOString(),
            cancelledBy: row.cancelledBy,
            reason: row.cancellationReason,
          }
        : null,
    version: row.version,
  };
}
