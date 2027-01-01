import { z } from 'zod';

import { PaginationQuerySchema } from './common.js';
import {
  collapseWhitespace,
  commaSeparatedFilter,
  CURRENCIES,
  CurrencySchema,
  DateOnlySchema,
  optionalText,
  requiredText,
  SearchSchema,
  VersionSchema,
} from './fields.js';
import { OrderChargeKindSchema } from './master-data.js';
import { OperationTypeSchema } from './operations.js';
import { OrderStatusSchema, positiveDecimal } from './orders.js';

/**
 * Finance contracts (Phase 7; spec FIN 01-11, section 5.4; client "Deposit"
 * menu, "Customer / Employee Expense" and "Invoicing and Payment"). Rules
 * confirmed for this phase are recorded in ADR 0009:
 *
 *  - every deposit, expense, order charge, operation expense, adjustment,
 *    invoice payment and reversal is an immutable ledger entry; balances are
 *    credits minus debits in USD, summed from the ledger;
 *  - order charges and operations post automatically and are corrected at
 *    their source; manual entries and invoice payments are reversed by hand;
 *  - invoices are billing documents in USD (no drafts); payments credit the
 *    customer and may exceed the outstanding amount (the excess is credit).
 */

// ---------------------------------------------------------------------------
// Enumerations and labels
// ---------------------------------------------------------------------------

export const LEDGER_ACCOUNT_TYPES = ['CUSTOMER', 'EMPLOYEE'] as const;
export type LedgerAccountType = (typeof LEDGER_ACCOUNT_TYPES)[number];
export const LedgerAccountTypeSchema = z.enum(LEDGER_ACCOUNT_TYPES, {
  error: 'Choose Customer or Employee',
});

export const LEDGER_ACCOUNT_TYPE_LABELS: Readonly<Record<LedgerAccountType, string>> = {
  CUSTOMER: 'Customer',
  EMPLOYEE: 'Employee',
};

export const LEDGER_ENTRY_KINDS = [
  'DEPOSIT',
  'EXPENSE',
  'ORDER_CHARGE',
  'OPERATION_EXPENSE',
  'OPERATION_ADJUSTMENT',
  'INVOICE_PAYMENT',
  'REVERSAL',
] as const;
export type LedgerEntryKind = (typeof LEDGER_ENTRY_KINDS)[number];
export const LedgerEntryKindSchema = z.enum(LEDGER_ENTRY_KINDS);

/** Filter labels of the ledger's "Transaction type" (the account type is a separate filter). */
export const LEDGER_ENTRY_KIND_LABELS: Readonly<Record<LedgerEntryKind, string>> = {
  DEPOSIT: 'Deposit',
  EXPENSE: 'Expense',
  ORDER_CHARGE: 'Order charge',
  OPERATION_EXPENSE: 'Operation expense',
  OPERATION_ADJUSTMENT: 'Operation adjustment',
  INVOICE_PAYMENT: 'Invoice payment',
  REVERSAL: 'Reversal',
};

/** Entered on the finance screens; the other kinds are posted by their source (ADR 0009). */
export const MANUAL_ENTRY_KINDS = [
  'DEPOSIT',
  'EXPENSE',
  'INVOICE_PAYMENT',
] as const satisfies readonly LedgerEntryKind[];

export function isManualEntryKind(kind: LedgerEntryKind): boolean {
  return (MANUAL_ENTRY_KINDS as readonly LedgerEntryKind[]).includes(kind);
}

export const LEDGER_DIRECTIONS = ['CREDIT', 'DEBIT'] as const;
export type LedgerDirection = (typeof LEDGER_DIRECTIONS)[number];
export const LedgerDirectionSchema = z.enum(LEDGER_DIRECTIONS);

export const PAYMENT_METHODS = ['CASH', 'BANK'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PaymentMethodSchema = z.enum(PAYMENT_METHODS, { error: 'Choose Cash or Bank' });

export const PAYMENT_METHOD_LABELS: Readonly<Record<PaymentMethod, string>> = {
  CASH: 'Cash',
  BANK: 'Bank',
};

export const EXPENSE_SCOPES = ['ORDER', 'OTHER'] as const;
export type ExpenseScope = (typeof EXPENSE_SCOPES)[number];
export const ExpenseScopeSchema = z.enum(EXPENSE_SCOPES, {
  error: 'Choose Order-related or Other',
});

export const EXPENSE_SCOPE_LABELS: Readonly<Record<ExpenseScope, string>> = {
  ORDER: 'Order-related',
  OTHER: 'Other',
};

/** Reasons a user may give; SOURCE_CORRECTED is reserved for automatic reversals. */
export const MANUAL_REVERSAL_REASONS = [
  'WRONG_ACCOUNT',
  'WRONG_AMOUNT',
  'WRONG_CURRENCY_OR_RATE',
  'WRONG_DATE',
  'DUPLICATE',
  'OTHER',
] as const;
export const REVERSAL_REASONS = [...MANUAL_REVERSAL_REASONS, 'SOURCE_CORRECTED'] as const;
export type ReversalReason = (typeof REVERSAL_REASONS)[number];
export const ReversalReasonSchema = z.enum(REVERSAL_REASONS);
export const ManualReversalReasonSchema = z.enum(MANUAL_REVERSAL_REASONS, {
  error: 'Choose a reversal reason',
});

export const REVERSAL_REASON_LABELS: Readonly<Record<ReversalReason, string>> = {
  WRONG_ACCOUNT: 'Wrong account',
  WRONG_AMOUNT: 'Wrong amount',
  WRONG_CURRENCY_OR_RATE: 'Wrong currency or rate',
  WRONG_DATE: 'Wrong date',
  DUPLICATE: 'Duplicate entry',
  OTHER: 'Other',
  SOURCE_CORRECTED: 'Source corrected',
};

/** A ledger entry is Posted until a reversal cancels it (then Reversed). */
export const LEDGER_ENTRY_STATUSES = ['POSTED', 'REVERSED'] as const;
export type LedgerEntryStatus = (typeof LEDGER_ENTRY_STATUSES)[number];
export const LedgerEntryStatusSchema = z.enum(LEDGER_ENTRY_STATUSES);

export const LEDGER_ENTRY_STATUS_LABELS: Readonly<Record<LedgerEntryStatus, string>> = {
  POSTED: 'Posted',
  REVERSED: 'Reversed',
};

/** No Draft status (ADR 0009). */
export const INVOICE_STATUSES = ['ISSUED', 'PARTIALLY_PAID', 'PAID', 'CANCELLED'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export const InvoiceStatusSchema = z.enum(INVOICE_STATUSES);

export const INVOICE_STATUS_LABELS: Readonly<Record<InvoiceStatus, string>> = {
  ISSUED: 'Issued',
  PARTIALLY_PAID: 'Partially Paid',
  PAID: 'Paid',
  CANCELLED: 'Cancelled',
};

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

export const MAX_FINANCE_SEQUENCE = 999_999;
export const LEDGER_NUMBER_PATTERN = /^FTX-\d{6}$/;
export const INVOICE_NUMBER_PATTERN = /^INV-\d{6}$/;
export const PAYMENT_NUMBER_PATTERN = /^PMT-\d{6}$/;

function formatSequence(prefix: string, sequence: number): string {
  return `${prefix}-${String(sequence).padStart(6, '0')}`;
}

export function formatLedgerNumber(sequence: number): string {
  return formatSequence('FTX', sequence);
}

export function formatInvoiceNumber(sequence: number): string {
  return formatSequence('INV', sequence);
}

export function formatPaymentNumber(sequence: number): string {
  return formatSequence('PMT', sequence);
}

// ---------------------------------------------------------------------------
// Decimal arithmetic shared by the screens and the API (spec FIN 04)
// ---------------------------------------------------------------------------

/**
 * Money travels as decimal strings. The screens preview totals with these
 * helpers, which work on integers of ten-thousandths (the 4-decimal strings
 * the API sends), so the preview and the API can never disagree through
 * floating point. Stored money is whole cents (ADR 0013), so the last two
 * digits of an amount from the API are always 0.
 */
const MONEY_SCALE = 4;
const SCALE_FACTOR = 10n ** BigInt(MONEY_SCALE);
const DECIMAL_TEXT = /^(-)?(\d+)(?:\.(\d+))?$/;
/** Ten-thousandths in a cent. */
const CENT_UNITS = SCALE_FACTOR / 100n;

/** Ten-thousandths of a decimal string; extra decimals are rounded half up. */
export function moneyUnits(value: string): bigint {
  const match = DECIMAL_TEXT.exec(value.trim().replace(/,/g, ''));
  if (!match) throw new Error(`Not a decimal amount: ${value}`);
  const negative = match[1] === '-';
  const whole = BigInt(match[2] ?? '0');
  const fraction = match[3] ?? '';
  let units =
    whole * SCALE_FACTOR + BigInt(fraction.slice(0, MONEY_SCALE).padEnd(MONEY_SCALE, '0'));
  if (fraction.length > MONEY_SCALE && Number(fraction[MONEY_SCALE]) >= 5) units += 1n;
  return negative ? -units : units;
}

/** Ten-thousandths back to a decimal string in the API's format ("1250.5000"). */
export function formatMoneyUnits(units: bigint): string {
  const negative = units < 0n;
  const absolute = negative ? -units : units;
  const whole = absolute / SCALE_FACTOR;
  const fraction = String(absolute % SCALE_FACTOR).padStart(MONEY_SCALE, '0');
  return `${negative ? '-' : ''}${String(whole)}.${fraction}`;
}

/** Sum of decimal strings, exact. */
export function sumMoney(values: readonly string[]): string {
  return formatMoneyUnits(values.reduce((total, value) => total + moneyUnits(value), 0n));
}

/** a − b, exact (may be negative). */
export function subtractMoney(a: string, b: string): string {
  return formatMoneyUnits(moneyUnits(a) - moneyUnits(b));
}

/**
 * Quantity × unit price, rounded half up to cents: the amount of an invoice
 * line, exactly as the database checks it (`round(q * p, 2)`; ADR 0013).
 */
export function lineAmount(quantity: string, unitPrice: string): string {
  const product = moneyUnits(quantity) * moneyUnits(unitPrice); // scale 8
  const perCent = SCALE_FACTOR * CENT_UNITS; // scale-8 units in a cent
  const cents = (product + perCent / 2n) / perCent;
  return formatMoneyUnits(cents * CENT_UNITS);
}

/**
 * What is left on an invoice, total − paid: positive is outstanding, negative
 * is credit. Amounts are whole cents (ADR 0013), so paying the amount shown
 * leaves exactly "0.0000".
 */
export function invoiceRemainder(totalUsd: string, paidUsd: string): string {
  return subtractMoney(totalUsd, paidUsd);
}

/**
 * The status an invoice's payments call for (ADR 0009, ADR 0013): Issued with
 * nothing paid, Paid once the amount paid reaches the total (overpayment stays
 * Paid), Partially Paid otherwise. The database checks the same rule
 * (`invoices_status_chk`).
 */
export function invoiceStatusFor(
  totalUsd: string,
  paidUsd: string,
): Exclude<InvoiceStatus, 'CANCELLED'> {
  const paid = moneyUnits(paidUsd);
  if (paid === 0n) return 'ISSUED';
  return paid < moneyUnits(totalUsd) ? 'PARTIALLY_PAID' : 'PAID';
}

// ---------------------------------------------------------------------------
// Field rules
// ---------------------------------------------------------------------------

/** Amounts in any currency: positive, at most 2 decimals as entered on the screens. */
export const FinanceAmountSchema = positiveDecimal(2, '154250.00');

/** Invoice quantities: positive, at most 4 decimals (e.g. tons). */
export const InvoiceQuantitySchema = positiveDecimal(4, '2');

/** Invoice unit prices in USD: positive, whole cents (ADR 0013). */
export const UnitPriceUsdSchema = positiveDecimal(2, '250.00');

const BankReferenceSchema = optionalText(100);
const BANK_REFERENCE_REQUIRED = 'Enter the bank reference';

/** The multipart field of the JSON body of each posting request. */
export const FINANCE_FORM_FIELDS = {
  deposit: 'deposit',
  expense: 'expense',
  reversal: 'reversal',
  payment: 'payment',
} as const;

/** The multipart field of the file attached to an entry. */
export const LEDGER_ATTACHMENT_FIELD = 'attachment';

/** An expense's invoice must be a PDF (client: "Mandatory upload of invoice in PDF format"). */
export const EXPENSE_ATTACHMENT_TYPES = ['application/pdf'] as const;
/** Optional receipts and reversal attachments may also be images (templates). */
export const RECEIPT_ATTACHMENT_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;

function checkBankReference(
  value: { readonly paymentMethod: PaymentMethod; readonly bankReference?: string | null },
  ctx: z.RefinementCtx,
): void {
  if (value.paymentMethod === 'BANK' && !value.bankReference) {
    ctx.addIssue({ code: 'custom', path: ['bankReference'], message: BANK_REFERENCE_REQUIRED });
  }
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

const accountFields = {
  accountType: LedgerAccountTypeSchema,
  accountId: z.uuid('Select an account'),
};

const moneyFields = {
  transactionDate: DateOnlySchema,
  paymentMethod: PaymentMethodSchema,
  currency: CurrencySchema,
  amount: FinanceAmountSchema,
  bankReference: BankReferenceSchema,
};

/**
 * A customer or employee deposit (client "Deposit" menu), posted at once
 * (ADR 0009). An optional receipt travels in {@link LEDGER_ATTACHMENT_FIELD}.
 */
export const CreateDepositRequestSchema = z
  .strictObject({
    ...accountFields,
    ...moneyFields,
    remarks: requiredText(500),
  })
  .superRefine(checkBankReference);
export type CreateDepositRequest = z.input<typeof CreateDepositRequestSchema>;
export type CreateDepositCommand = z.output<typeof CreateDepositRequestSchema>;

/**
 * A customer or employee expense (client "Customer / Employee Expense"),
 * posted at once with its required PDF invoice in
 * {@link LEDGER_ATTACHMENT_FIELD}. An order-related expense names the order
 * and may name one of its operations.
 */
export const CreateExpenseRequestSchema = z
  .strictObject({
    ...accountFields,
    ...moneyFields,
    expenseScope: ExpenseScopeSchema,
    orderId: z.uuid('Select the related order').nullable().optional(),
    operationId: z.uuid('Select an operation').nullable().optional(),
    expenseTypeId: z.uuid('Select an expense type'),
    reason: requiredText(500),
  })
  .superRefine((value, ctx) => {
    checkBankReference(value, ctx);
    if (value.expenseScope === 'ORDER' && !value.orderId) {
      ctx.addIssue({ code: 'custom', path: ['orderId'], message: 'Select the related order' });
    }
    if (value.expenseScope === 'OTHER' && (value.orderId || value.operationId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['orderId'],
        message: 'Only an order-related expense names an order',
      });
    }
  });
export type CreateExpenseRequest = z.input<typeof CreateExpenseRequestSchema>;
export type CreateExpenseCommand = z.output<typeof CreateExpenseRequestSchema>;

/**
 * Reversal of a posted deposit, expense or invoice payment (spec FIN 08; ADR
 * 0009): a reason, an explanation, the date and the entry's number typed
 * again. An optional attachment travels in {@link LEDGER_ATTACHMENT_FIELD}.
 */
export const ReverseLedgerEntryRequestSchema = z.strictObject({
  reason: ManualReversalReasonSchema,
  explanation: requiredText(500),
  reversalDate: DateOnlySchema,
  /** The entry number typed by the user, e.g. `FTX-000417`. */
  confirmation: z
    .string({ error: 'Type the transaction number to confirm' })
    .transform((value) => collapseWhitespace(value).toUpperCase())
    .pipe(z.string().min(1, 'Type the transaction number to confirm')),
});
export type ReverseLedgerEntryRequest = z.input<typeof ReverseLedgerEntryRequestSchema>;
export type ReverseLedgerEntryCommand = z.output<typeof ReverseLedgerEntryRequestSchema>;

/** At most this many lines on one invoice (ADR 0015; `invoice_lines_line_number_chk`). */
export const MAX_INVOICE_LINES = 200;

export const InvoiceLineRequestSchema = z.strictObject({
  description: requiredText(200),
  quantity: InvoiceQuantitySchema,
  unitPriceUsd: UnitPriceUsdSchema,
  /**
   * Set when the line bills one of the order's costs: a charge, an operation or
   * a Finance expense (its ledger entry). Its quantity and price must then be
   * those of the draft; the API refuses any other amount (ADR 0015).
   */
  orderChargeId: z.uuid().nullable().optional(),
  operationId: z.uuid().nullable().optional(),
  ledgerTransactionId: z.uuid().nullable().optional(),
});
export type InvoiceLineRequest = z.input<typeof InvoiceLineRequestSchema>;

/** A new internal invoice, issued at once (ADR 0009: no drafts). Lines are in USD. */
export const CreateInvoiceRequestSchema = z
  .strictObject({
    customerId: z.uuid('Select a customer'),
    orderId: z.uuid('Select an order').nullable().optional(),
    issueDate: DateOnlySchema,
    notes: optionalText(1000, { multiline: true }),
    lines: z
      .array(InvoiceLineRequestSchema, { error: 'Add at least one line' })
      .min(1, 'Add at least one line')
      .max(MAX_INVOICE_LINES, `At most ${String(MAX_INVOICE_LINES)} lines`),
  })
  .superRefine((value, ctx) => {
    const billed = new Set<string>();
    value.lines.forEach((line, index) => {
      const sources = [line.orderChargeId, line.operationId, line.ledgerTransactionId].filter(
        (id) => id !== null && id !== undefined,
      );
      const refuse = (message: string) => {
        ctx.addIssue({ code: 'custom', path: ['lines', index, 'description'], message });
      };
      if (sources.length > 1) refuse('A line bills one charge, operation or expense, not several');
      if (sources.length > 0 && !value.orderId) refuse("An order's costs need the linked order");
      for (const id of sources) {
        if (billed.has(id)) refuse('This cost is already on another line of this invoice');
        billed.add(id);
      }
    });
  });
export type CreateInvoiceRequest = z.input<typeof CreateInvoiceRequestSchema>;
export type CreateInvoiceCommand = z.output<typeof CreateInvoiceRequestSchema>;

/** Cancels an invoice without posted payments (ADR 0009). */
export const CancelInvoiceRequestSchema = z.strictObject({
  version: VersionSchema,
  reason: requiredText(500),
  confirmation: z
    .string({ error: 'Type the invoice number to confirm' })
    .transform((value) => collapseWhitespace(value).toUpperCase())
    .pipe(z.string().min(1, 'Type the invoice number to confirm')),
});
export type CancelInvoiceRequest = z.input<typeof CancelInvoiceRequestSchema>;
export type CancelInvoiceCommand = z.output<typeof CancelInvoiceRequestSchema>;

/**
 * A payment received against an invoice (spec FIN 07): posted as a credit to
 * the customer's ledger. An optional receipt travels in
 * {@link LEDGER_ATTACHMENT_FIELD}.
 */
export const RecordPaymentRequestSchema = z
  .strictObject({
    paymentDate: DateOnlySchema,
    paymentMethod: PaymentMethodSchema,
    currency: CurrencySchema,
    amount: FinanceAmountSchema,
    bankReference: BankReferenceSchema,
    remarks: optionalText(500),
  })
  .superRefine(checkBankReference);
export type RecordPaymentRequest = z.input<typeof RecordPaymentRequestSchema>;
export type RecordPaymentCommand = z.output<typeof RecordPaymentRequestSchema>;

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export const LEDGER_SORT_FIELDS = ['transactionDate', 'number', 'amountUsd'] as const;

export const LedgerListQuerySchema = PaginationQuerySchema.extend({
  search: SearchSchema,
  accountType: LedgerAccountTypeSchema.optional(),
  customerId: z.uuid().optional(),
  employeeId: z.uuid().optional(),
  orderId: z.uuid().optional(),
  kind: commaSeparatedFilter(LedgerEntryKindSchema, LEDGER_ENTRY_KINDS.length),
  currency: commaSeparatedFilter(CurrencySchema, CURRENCIES.length),
  status: LedgerEntryStatusSchema.optional(),
  from: DateOnlySchema.optional(),
  to: DateOnlySchema.optional(),
  sort: z.enum(LEDGER_SORT_FIELDS).default('transactionDate'),
  order: z.enum(['asc', 'desc']).default('desc'),
})
  .strict()
  .refine((query) => !query.from || !query.to || query.from < query.to, {
    error: 'The end date must be after the start date',
    path: ['to'],
  });
export type LedgerListQuery = z.infer<typeof LedgerListQuerySchema>;

/** Accounts to pick on the deposit and expense screens, with their balances. */
export const FinanceAccountOptionsQuerySchema = z.strictObject({
  accountType: LedgerAccountTypeSchema,
  search: SearchSchema,
});
export type FinanceAccountOptionsQuery = z.infer<typeof FinanceAccountOptionsQuerySchema>;

export const FinanceAccountParamsSchema = z.strictObject({
  accountType: LedgerAccountTypeSchema,
  id: z.uuid('Invalid identifier'),
});
export type FinanceAccountParams = z.infer<typeof FinanceAccountParamsSchema>;

/** The rate in force on a date and, when an amount is given, its USD value. */
export const FinanceConversionQuerySchema = z.strictObject({
  currency: CurrencySchema,
  date: DateOnlySchema,
  amount: FinanceAmountSchema.optional(),
});
export type FinanceConversionQuery = z.infer<typeof FinanceConversionQuerySchema>;

/** Orders to pick for an order-related expense or an invoice; customerId narrows to one customer. */
export const FinanceOrderOptionsQuerySchema = z.strictObject({
  search: SearchSchema,
  customerId: z.uuid().optional(),
});
export type FinanceOrderOptionsQuery = z.infer<typeof FinanceOrderOptionsQuerySchema>;

export const INVOICE_SORT_FIELDS = ['issueDate', 'number', 'totalUsd'] as const;

export const InvoiceListQuerySchema = PaginationQuerySchema.extend({
  search: SearchSchema,
  status: commaSeparatedFilter(InvoiceStatusSchema, INVOICE_STATUSES.length),
  customerId: z.uuid().optional(),
  orderId: z.uuid().optional(),
  from: DateOnlySchema.optional(),
  to: DateOnlySchema.optional(),
  sort: z.enum(INVOICE_SORT_FIELDS).default('issueDate'),
  order: z.enum(['asc', 'desc']).default('desc'),
})
  .strict()
  .refine((query) => !query.from || !query.to || query.from < query.to, {
    error: 'The end date must be after the start date',
    path: ['to'],
  });
export type InvoiceListQuery = z.infer<typeof InvoiceListQuerySchema>;

/** Prefill of a new invoice from its order (lines and existing invoices). */
export const InvoiceDraftQuerySchema = z.strictObject({
  orderId: z.uuid('Select an order'),
});
export type InvoiceDraftQuery = z.infer<typeof InvoiceDraftQuerySchema>;

export const InvoicePdfQuerySchema = z.strictObject({
  disposition: z.enum(['inline', 'attachment']).default('attachment'),
});
export type InvoicePdfQuery = z.infer<typeof InvoicePdfQuerySchema>;

export const LedgerDocumentQuerySchema = InvoicePdfQuerySchema;

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

const userRef = z.object({ id: z.uuid(), displayName: z.string() });

/** A customer or employee account as the finance screens show it. */
export const FinanceAccountSchema = z.object({
  accountType: LedgerAccountTypeSchema,
  id: z.uuid(),
  /** CUS-00001 or EMP-00001. */
  code: z.string(),
  /** Company name (customer) or full name (employee). */
  name: z.string(),
  /** Customer name of a customer; department of an employee. */
  secondary: z.string().nullable(),
  archived: z.boolean(),
  /** Credits minus debits in USD at database precision; may be negative. */
  balanceUsd: z.string(),
});
export type FinanceAccount = z.infer<typeof FinanceAccountSchema>;

/** The rate snapshot an amount was (or would be) converted with. */
export const RateSnapshotSchema = z.object({
  /** Null for USD (rate 1). */
  exchangeRateId: z.uuid().nullable(),
  unitsPerUsd: z.string(),
  effectiveDate: DateOnlySchema.nullable(),
  recordedBy: z.string().nullable(),
});
export type RateSnapshot = z.infer<typeof RateSnapshotSchema>;

export const FinanceConversionSchema = z.object({
  currency: CurrencySchema,
  date: DateOnlySchema,
  /** Null when no rate of the currency is in force on the date. */
  rate: RateSnapshotSchema.nullable(),
  /** Null without an amount or a rate. */
  amountUsd: z.string().nullable(),
});
export type FinanceConversion = z.infer<typeof FinanceConversionSchema>;

export const FinanceExpenseTypeOptionSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
});
export type FinanceExpenseTypeOption = z.infer<typeof FinanceExpenseTypeOptionSchema>;

export const FinanceOrderOptionSchema = z.object({
  id: z.uuid(),
  orderNumber: z.string(),
  orderDate: DateOnlySchema,
  status: OrderStatusSchema,
  customer: z.object({ id: z.uuid(), code: z.string(), companyName: z.string() }),
});
export type FinanceOrderOption = z.infer<typeof FinanceOrderOptionSchema>;

/** An order in the picker, with the container number that matched the search, if one did. */
export const FinanceOrderMatchSchema = FinanceOrderOptionSchema.extend({
  matchedContainer: z.string().nullable(),
});
export type FinanceOrderMatch = z.infer<typeof FinanceOrderMatchSchema>;

export const FinanceOperationOptionSchema = z.object({
  id: z.uuid(),
  fileNumber: z.string(),
  operationType: OperationTypeSchema,
  operationDate: DateOnlySchema,
  expenseTypeName: z.string(),
  amountUsd: z.string(),
});
export type FinanceOperationOption = z.infer<typeof FinanceOperationOptionSchema>;

/** A ledger entry in a list (approved Finance workspace). */
export const LedgerEntrySummarySchema = z.object({
  id: z.uuid(),
  number: z.string(),
  account: FinanceAccountSchema.omit({ balanceUsd: true }),
  kind: LedgerEntryKindSchema,
  /** "Customer Deposit", "Service Charge", "Customer Expense Reversal"… */
  typeLabel: z.string(),
  direction: LedgerDirectionSchema,
  transactionDate: DateOnlySchema,
  currency: CurrencySchema,
  amount: z.string(),
  unitsPerUsd: z.string(),
  amountUsd: z.string(),
  /** The balance effect: +amountUsd for a credit, −amountUsd for a debit. */
  signedUsd: z.string(),
  /** Bank reference, order number, File Number or "Reverses FTX-…". */
  reference: z.string().nullable(),
  status: LedgerEntryStatusSchema,
  /** Posted by its source (order charge, operation) rather than on the finance screens. */
  automatic: z.boolean(),
  postedAt: z.iso.datetime(),
  postedBy: userRef,
});
export type LedgerEntrySummary = z.infer<typeof LedgerEntrySummarySchema>;

export const LedgerDocumentSchema = z.object({
  id: z.uuid(),
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  uploadedAt: z.iso.datetime(),
});
export type LedgerDocument = z.infer<typeof LedgerDocumentSchema>;

const entryRef = z.object({ id: z.uuid(), number: z.string(), typeLabel: z.string() });

export const LedgerEntryDetailSchema = LedgerEntrySummarySchema.extend({
  paymentMethod: PaymentMethodSchema.nullable(),
  bankReference: z.string().nullable(),
  /** Deposit remarks or expense reason. */
  remarks: z.string().nullable(),
  expenseScope: ExpenseScopeSchema.nullable(),
  expenseType: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  order: z.object({ id: z.uuid(), orderNumber: z.string() }).nullable(),
  operation: z
    .object({
      id: z.uuid(),
      fileNumber: z.string(),
      operationType: OperationTypeSchema,
      version: z.number().int().nullable(),
    })
    .nullable(),
  orderCharge: z
    .object({
      kind: OrderChargeKindSchema,
      quantity: z.string(),
      rateUsd: z.string(),
    })
    .nullable(),
  rate: RateSnapshotSchema,
  /** The balance of the account just before and just after this entry (posting order). */
  balance: z.object({ before: z.string(), after: z.string() }),
  document: LedgerDocumentSchema.nullable(),
  /** The entry this one reverses. */
  reverses: entryRef.nullable(),
  /** The reversal of this entry, once reversed. */
  reversal: z
    .object({
      id: z.uuid(),
      number: z.string(),
      reason: ReversalReasonSchema,
      explanation: z.string(),
      transactionDate: DateOnlySchema,
      postedAt: z.iso.datetime(),
      postedBy: userRef,
    })
    .nullable(),
  /** Reason, explanation of a reversal entry. */
  reversalReason: ReversalReasonSchema.nullable(),
  reversalExplanation: z.string().nullable(),
  invoicePayment: z
    .object({
      id: z.uuid(),
      number: z.string(),
      invoiceId: z.uuid(),
      invoiceNumber: z.string(),
    })
    .nullable(),
  /** Whether a user may reverse it now, and why not (ADR 0009). */
  reversible: z.boolean(),
  notReversibleReason: z.string().nullable(),
  /** The account's current balance (for the reversal preview). */
  accountBalanceUsd: z.string(),
});
export type LedgerEntryDetail = z.infer<typeof LedgerEntryDetailSchema>;

/** Cards of the Ledger tab. */
export const FinanceOverviewSchema = z.object({
  /** Sum of every customer's balance. */
  customerBalancesUsd: z.string(),
  customerAccounts: z.number().int(),
  employeeBalancesUsd: z.string(),
  employeeAccounts: z.number().int(),
  /** Entries posted this calendar month (Africa/Addis_Ababa), reversals excluded. */
  postedThisMonthUsd: z.string(),
  postedThisMonthCount: z.number().int(),
  month: z.string(),
});
export type FinanceOverview = z.infer<typeof FinanceOverviewSchema>;

/** Cards of the Invoices tab. */
export const InvoiceOverviewSchema = z.object({
  /** Invoices not cancelled: count and total. */
  issuedCount: z.number().int(),
  issuedTotalUsd: z.string(),
  /** Total minus paid of invoices not cancelled and not fully paid. */
  outstandingUsd: z.string(),
  outstandingCount: z.number().int(),
  /** Payments (not reversed) dated this calendar month. */
  paidThisMonthUsd: z.string(),
  month: z.string(),
});
export type InvoiceOverview = z.infer<typeof InvoiceOverviewSchema>;

export const InvoiceSummarySchema = z.object({
  id: z.uuid(),
  number: z.string(),
  customer: z.object({ id: z.uuid(), code: z.string(), companyName: z.string() }),
  order: z.object({ id: z.uuid(), orderNumber: z.string() }).nullable(),
  issueDate: DateOnlySchema,
  totalUsd: z.string(),
  paidUsd: z.string(),
  /** max(total − paid, 0). */
  outstandingUsd: z.string(),
  /** max(paid − total, 0): overpayment left on the customer's balance as credit. */
  creditUsd: z.string(),
  status: InvoiceStatusSchema,
  createdAt: z.iso.datetime(),
  createdBy: userRef,
});
export type InvoiceSummary = z.infer<typeof InvoiceSummarySchema>;

export const INVOICE_LINE_SOURCES = [
  'FILE_COST',
  'SERVICE_CHARGE',
  'OPERATION',
  'EXPENSE',
  'OTHER',
] as const;
export type InvoiceLineSource = (typeof INVOICE_LINE_SOURCES)[number];

export const INVOICE_LINE_SOURCE_LABELS: Readonly<Record<InvoiceLineSource, string>> = {
  FILE_COST: 'File cost',
  SERVICE_CHARGE: 'Service charge',
  OPERATION: 'Operations expenses',
  EXPENSE: 'Finance expenses',
  OTHER: 'Other charges',
};

const operationRef = z.object({ id: z.uuid(), fileNumber: z.string() });
const ledgerEntryRef = z.object({ id: z.uuid(), number: z.string() });

/** How a cost was paid, kept on the line as it was when the invoice was issued (ADR 0015). */
const costDetails = {
  supplierReference: z.string().nullable(),
  /** The quantity and unit cost in DJF; both null for a charge or a cost paid in ETB or USD. */
  costQuantity: z.string().nullable(),
  unitCostDjf: z.string().nullable(),
};

/**
 * How a cost was paid, as printed under its line: "Supplier ref: INV-77 · 3 × 3,000 DJF".
 * Null when there is nothing to add, as for a charge or a hand-typed line.
 */
export function costDetailText(line: {
  readonly supplierReference: string | null;
  readonly costQuantity: string | null;
  readonly unitCostDjf: string | null;
}): string | null {
  const parts = [
    line.supplierReference ? `Supplier ref: ${line.supplierReference}` : null,
    line.costQuantity && line.unitCostDjf
      ? `${groupedDecimal(line.costQuantity, 0)} × ${groupedDecimal(line.unitCostDjf, 2)} DJF`
      : null,
  ].filter((part) => part !== null);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** "3000.5000" as "3,000.50"; a whole number has no decimals. */
function groupedDecimal(value: string, minDecimals: number): string {
  const [whole = '0', fraction = ''] = value.split('.');
  const trimmed = fraction.replace(/0+$/, '');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return trimmed === '' ? grouped : `${grouped}.${trimmed.padEnd(minDecimals, '0')}`;
}

export const InvoiceLineSchema = z.object({
  lineNumber: z.number().int(),
  description: z.string(),
  quantity: z.string(),
  unitPriceUsd: z.string(),
  amountUsd: z.string(),
  source: z.enum(INVOICE_LINE_SOURCES),
  ...costDetails,
  orderChargeId: z.uuid().nullable(),
  operation: operationRef.nullable(),
  ledgerEntry: ledgerEntryRef.nullable(),
});
export type InvoiceLine = z.infer<typeof InvoiceLineSchema>;

export const InvoicePaymentSchema = z.object({
  id: z.uuid(),
  number: z.string(),
  paymentDate: DateOnlySchema,
  paymentMethod: PaymentMethodSchema,
  bankReference: z.string().nullable(),
  remarks: z.string().nullable(),
  currency: CurrencySchema,
  amount: z.string(),
  unitsPerUsd: z.string(),
  amountUsd: z.string(),
  status: LedgerEntryStatusSchema,
  ledgerEntry: z.object({ id: z.uuid(), number: z.string() }),
  receipt: LedgerDocumentSchema.nullable(),
  recordedAt: z.iso.datetime(),
  recordedBy: userRef,
});
export type InvoicePayment = z.infer<typeof InvoicePaymentSchema>;

export const InvoiceDetailSchema = InvoiceSummarySchema.extend({
  notes: z.string().nullable(),
  lines: z.array(InvoiceLineSchema),
  /** Line totals by source: the template's "Cost summary". */
  costSummary: z.array(z.object({ source: z.enum(INVOICE_LINE_SOURCES), amountUsd: z.string() })),
  payments: z.array(InvoicePaymentSchema),
  cancellation: z
    .object({ cancelledAt: z.iso.datetime(), cancelledBy: userRef, reason: z.string() })
    .nullable(),
  version: z.number().int(),
});
export type InvoiceDetail = z.infer<typeof InvoiceDetailSchema>;

/** A cost of the order that is not invoiced yet, as the invoice line that bills it. */
export const InvoiceDraftLineSchema = z.object({
  description: z.string(),
  quantity: z.string(),
  unitPriceUsd: z.string(),
  amountUsd: z.string(),
  source: z.enum(INVOICE_LINE_SOURCES),
  ...costDetails,
  orderChargeId: z.uuid().nullable(),
  operation: operationRef.nullable(),
  ledgerEntry: ledgerEntryRef.nullable(),
});
export type InvoiceDraftLine = z.infer<typeof InvoiceDraftLineSchema>;

/**
 * Why an invoiced cost needs attention (ADR 0015; a warning, the invoice never changes):
 *  - AMOUNT_CHANGED: the operation was corrected or the charge recalculated;
 *  - NOT_APPLICABLE: the order no longer has this charge;
 *  - OTHER_CUSTOMER: the order moved to another customer after the invoice.
 */
export const INVOICED_COST_ISSUES = ['AMOUNT_CHANGED', 'NOT_APPLICABLE', 'OTHER_CUSTOMER'] as const;
export type InvoicedCostIssue = (typeof INVOICED_COST_ISSUES)[number];

/** A cost of the order on an invoice that is not cancelled. */
export const InvoicedCostSchema = z.object({
  description: z.string(),
  source: z.enum(INVOICE_LINE_SOURCES),
  invoice: z.object({
    id: z.uuid(),
    number: z.string(),
    status: InvoiceStatusSchema,
    customerName: z.string(),
  }),
  /** The amount on that invoice, and what the cost is now (null when it no longer applies). */
  invoicedUsd: z.string(),
  currentUsd: z.string().nullable(),
  issue: z.enum(INVOICED_COST_ISSUES).nullable(),
  operation: operationRef.nullable(),
  ledgerEntry: ledgerEntryRef.nullable(),
});
export type InvoicedCost = z.infer<typeof InvoicedCostSchema>;

export const InvoiceDraftSchema = z.object({
  order: FinanceOrderOptionSchema,
  /**
   * Every cost not invoiced yet. One invoice takes at most MAX_INVOICE_LINES
   * of them; the rest wait for the next invoice.
   */
  lines: z.array(InvoiceDraftLineSchema),
  alreadyInvoiced: z.array(InvoicedCostSchema),
  /** Invoices of the order that are not cancelled (the editor warns about them). */
  existingInvoices: z.array(
    z.object({
      id: z.uuid(),
      number: z.string(),
      status: InvoiceStatusSchema,
      totalUsd: z.string(),
    }),
  ),
});
export type InvoiceDraft = z.infer<typeof InvoiceDraftSchema>;
