import {
  CancelInvoiceRequestSchema,
  CreateDepositRequestSchema,
  CreateExpenseRequestSchema,
  CreateInvoiceRequestSchema,
  FINANCE_FORM_FIELDS,
  FinanceAccountOptionsQuerySchema,
  FinanceAccountSchema,
  FinanceConversionQuerySchema,
  FinanceConversionSchema,
  FinanceExpenseTypeOptionSchema,
  FinanceOperationOptionSchema,
  FinanceOrderMatchSchema,
  FinanceOrderOptionSchema,
  FinanceOrderOptionsQuerySchema,
  FinanceOverviewSchema,
  HEADERS,
  InvoiceDetailSchema,
  InvoiceDraftQuerySchema,
  InvoiceDraftSchema,
  InvoiceListQuerySchema,
  InvoiceOverviewSchema,
  InvoicePdfQuerySchema,
  InvoiceSummarySchema,
  LEDGER_ATTACHMENT_FIELD,
  LedgerDocumentQuerySchema,
  LedgerEntryDetailSchema,
  LedgerEntrySummarySchema,
  LedgerListQuerySchema,
  RecordPaymentRequestSchema,
  ReverseLedgerEntryRequestSchema,
} from '@lcs/contracts';
import { z } from 'zod';

import { type JsonSchema, operation, schema, VALIDATION } from './builders.js';

const FINANCE = 'Finance';
const INVOICES = 'Invoices';

const IDEMPOTENCY_PARAMETER = {
  name: 'Idempotency-Key',
  in: 'header',
  required: false,
  description:
    'Optional duplicate-submission key (8-200 letters, digits, `-`, `_`, `.` or `:`). A repeat ' +
    'with the same key and content returns the record already posted, with the response header ' +
    `\`${HEADERS.idempotentReplayed}: true\`; the same key with other content answers 409.`,
  schema: { type: 'string' },
};

const UPLOAD_ERRORS = {
  '409': 'CONFLICT (already reversed, not reversible, Idempotency-Key reused with other content)',
  '413': 'PAYLOAD_TOO_LARGE',
  '415': 'UNSUPPORTED_MEDIA_TYPE (not multipart/form-data)',
  '422':
    'VALIDATION_ERROR: body fields, `attachment` (wrong type or signature, empty, too large, ' +
    'missing invoice PDF), no rate in force on the date, archived account or expense type',
  '429': 'RATE_LIMITED (upload limit)',
} as const;

/** A JSON field plus one optional or required file in `attachment`. */
function multipartBody(jsonField: string, body: z.ZodType, attachment: string, required: boolean) {
  return {
    required: true,
    content: {
      'multipart/form-data': {
        schema: {
          type: 'object',
          required: [jsonField, ...(required ? [LEDGER_ATTACHMENT_FIELD] : [])],
          properties: {
            [jsonField]: {
              type: 'string',
              contentMediaType: 'application/json',
              contentSchema: schema(body, 'input'),
              description: 'The request body as JSON',
            },
            [LEDGER_ATTACHMENT_FIELD]: {
              type: 'string',
              format: 'binary',
              description: attachment,
            },
          },
        },
      },
    },
  };
}

function withBody(
  spec: JsonSchema,
  body: ReturnType<typeof multipartBody>,
  extraParameters: JsonSchema[] = [],
) {
  const parameters = [...((spec.parameters as JsonSchema[] | undefined) ?? []), ...extraParameters];
  return { ...spec, requestBody: body, ...(parameters.length > 0 ? { parameters } : {}) };
}

/** Phase 7 endpoints (spec section 7.3 "Ledger" and "Invoices"; ADR 0009). */
export function financePaths(): Record<string, JsonSchema> {
  const accountTypeParameter = {
    name: 'accountType',
    in: 'path',
    required: true,
    schema: { type: 'string', enum: ['CUSTOMER', 'EMPLOYEE'] },
  };
  const account = operation({
    tag: FINANCE,
    summary: 'One customer or employee account with its balance',
    permissions: ['finance.view', 'finance.post', 'invoices.manage'],
    withId: true,
    response: FinanceAccountSchema,
  });
  return {
    '/finance/overview': {
      get: operation({
        tag: FINANCE,
        summary: 'Ledger cards: customer and employee balances, posted this month',
        permissions: ['finance.view'],
        response: FinanceOverviewSchema,
      }),
    },
    '/finance/accounts': {
      get: operation({
        tag: FINANCE,
        summary: 'Active customers or employees with their balances (at most 20)',
        permissions: ['finance.view', 'finance.post', 'invoices.manage'],
        query: FinanceAccountOptionsQuerySchema,
        response: z.array(FinanceAccountSchema),
        errors: VALIDATION,
      }),
    },
    '/finance/accounts/{accountType}/{id}': {
      get: { ...account, parameters: [accountTypeParameter, ...(account.parameters as [])] },
    },
    '/finance/conversion': {
      get: operation({
        tag: FINANCE,
        summary: 'The rate in force on a date and the USD value of an amount',
        description:
          'Calculated exactly as posting will (amount ÷ units per USD, half up, to cents).',
        permissions: ['finance.post', 'invoices.pay'],
        query: FinanceConversionQuerySchema,
        response: FinanceConversionSchema,
        errors: VALIDATION,
      }),
    },
    '/finance/expense-type-options': {
      get: operation({
        tag: FINANCE,
        summary: 'Active expense types for manual expenses',
        permissions: ['finance.post'],
        response: z.array(FinanceExpenseTypeOptionSchema),
      }),
    },
    '/finance/order-options': {
      get: operation({
        tag: FINANCE,
        summary: 'Orders for order-related expenses and invoices (at most 20)',
        description:
          'Orders of any status. `search` also matches container numbers, with or without spaces ' +
          'and dashes; `matchedContainer` is the one that matched.',
        permissions: ['finance.post', 'invoices.manage'],
        query: FinanceOrderOptionsQuerySchema,
        response: z.array(FinanceOrderMatchSchema),
      }),
    },
    '/finance/order-options/{id}': {
      get: operation({
        tag: FINANCE,
        summary: 'One order as an option',
        permissions: ['finance.post', 'invoices.manage'],
        withId: true,
        response: FinanceOrderOptionSchema,
      }),
    },
    '/finance/order-options/{id}/operations': {
      get: operation({
        tag: FINANCE,
        summary: 'The operations of an order, to link an expense',
        permissions: ['finance.post'],
        withId: true,
        response: z.array(FinanceOperationOptionSchema),
      }),
    },
    '/finance/ledger': {
      get: operation({
        tag: FINANCE,
        summary: 'List ledger transactions',
        description:
          'Filters combine: account type, `customerId`, `employeeId`, `orderId`, `kind` ' +
          '(comma-separated), currency, status (Posted / Reversed) and the transaction date from ' +
          '`from` (inclusive) to `to` (exclusive). The search matches the number, account, bank ' +
          'reference, remarks, order number and File Number.',
        permissions: ['finance.view'],
        query: LedgerListQuerySchema,
        response: LedgerEntrySummarySchema,
        page: true,
        errors: VALIDATION,
      }),
    },
    '/finance/ledger/{id}': {
      get: operation({
        tag: FINANCE,
        summary: 'A ledger transaction with its rate snapshot, balance before / after and links',
        permissions: ['finance.view'],
        withId: true,
        response: LedgerEntryDetailSchema,
      }),
    },
    '/finance/ledger/{id}/document/content': {
      get: operation({
        tag: FINANCE,
        summary: 'Download the supporting document of a transaction',
        permissions: ['finance.view'],
        withId: true,
        query: LedgerDocumentQuerySchema,
        response: z.unknown(),
      }),
    },
    '/finance/deposits': {
      post: withBody(
        operation({
          tag: FINANCE,
          summary: 'Post a customer or employee deposit (a credit)',
          description:
            `\`multipart/form-data\`: the \`${FINANCE_FORM_FIELDS.deposit}\` field holds the JSON ` +
            'body; an optional receipt (PDF, JPEG or PNG) goes in `attachment`.',
          permissions: ['finance.post'],
          mutation: true,
          response: LedgerEntryDetailSchema,
          status: '201',
          errors: UPLOAD_ERRORS,
        }),
        multipartBody(
          FINANCE_FORM_FIELDS.deposit,
          CreateDepositRequestSchema,
          'Receipt (PDF, JPEG or PNG)',
          false,
        ),
        [IDEMPOTENCY_PARAMETER],
      ),
    },
    '/finance/expenses': {
      post: withBody(
        operation({
          tag: FINANCE,
          summary: 'Post a customer or employee expense (a debit) with its PDF invoice',
          description:
            `\`multipart/form-data\`: the \`${FINANCE_FORM_FIELDS.expense}\` field holds the JSON ` +
            'body; the PDF invoice (required) goes in `attachment`.',
          permissions: ['finance.post'],
          mutation: true,
          response: LedgerEntryDetailSchema,
          status: '201',
          errors: UPLOAD_ERRORS,
        }),
        multipartBody(
          FINANCE_FORM_FIELDS.expense,
          CreateExpenseRequestSchema,
          'Invoice (PDF)',
          true,
        ),
        [IDEMPOTENCY_PARAMETER],
      ),
    },
    '/finance/ledger/{id}/reversal': {
      post: withBody(
        operation({
          tag: FINANCE,
          summary: 'Reverse a deposit, expense or invoice payment',
          description:
            'Creates a linked entry in the opposite direction with the same amounts and rate ' +
            'snapshot; both stay visible. Automatic entries (order charges, operations) are ' +
            'corrected at their source and refused here, and so is an expense on an invoice that ' +
            'is not cancelled. Reversing a payment recalculates its ' +
            'invoice. Requires the number typed again in `confirmation`.',
          permissions: ['finance.reverse'],
          mutation: true,
          withId: true,
          response: LedgerEntryDetailSchema,
          errors: UPLOAD_ERRORS,
        }),
        multipartBody(
          FINANCE_FORM_FIELDS.reversal,
          ReverseLedgerEntryRequestSchema,
          'Optional supporting attachment (PDF, JPEG or PNG)',
          false,
        ),
      ),
    },
    '/invoices/overview': {
      get: operation({
        tag: INVOICES,
        summary: 'Invoice cards: issued, outstanding, paid this month',
        permissions: ['invoices.view'],
        response: InvoiceOverviewSchema,
      }),
    },
    '/invoices/draft': {
      get: operation({
        tag: INVOICES,
        summary: "An order's costs: not yet invoiced, already invoiced, and its open invoices",
        description:
          'Costs are the charges in force, operations and Finance expenses of the customer for the ' +
          'order. An invoiced cost says what changed since (`issue`); the invoice never changes ' +
          '(ADR 0015).',
        permissions: ['invoices.view', 'invoices.manage'],
        query: InvoiceDraftQuerySchema,
        response: InvoiceDraftSchema,
        errors: VALIDATION,
      }),
    },
    '/invoices': {
      get: operation({
        tag: INVOICES,
        summary: 'List internal invoices',
        permissions: ['invoices.view'],
        query: InvoiceListQuerySchema,
        response: InvoiceSummarySchema,
        page: true,
        errors: VALIDATION,
      }),
      post: {
        ...operation({
          tag: INVOICES,
          summary: 'Issue an internal invoice (no drafts; USD lines)',
          description:
            'Allocates the next INV- number. Issuing changes no balance (ADR 0009). Lines taken ' +
            "from the order's costs bill one charge, operation or Finance expense of the linked " +
            'order at its present amount, each cost on one invoice only (ADR 0015).',
          permissions: ['invoices.manage'],
          mutation: true,
          body: CreateInvoiceRequestSchema,
          response: InvoiceDetailSchema,
          status: '201',
          errors: {
            '409':
              'CONFLICT (a cost is already invoiced or changed: refresh the costs; or Idempotency-Key reused)',
            '422': 'VALIDATION_ERROR',
          },
        }),
        parameters: [IDEMPOTENCY_PARAMETER],
      },
    },
    '/invoices/{id}': {
      get: operation({
        tag: INVOICES,
        summary: 'An invoice with its lines, cost summary and payments',
        permissions: ['invoices.view'],
        withId: true,
        response: InvoiceDetailSchema,
      }),
    },
    '/invoices/{id}/pdf': {
      get: operation({
        tag: INVOICES,
        summary: 'The invoice as a PDF (rendered on request; audited)',
        permissions: ['invoices.view'],
        withId: true,
        query: InvoicePdfQuerySchema,
        response: z.unknown(),
      }),
    },
    '/invoices/{id}/cancellation': {
      post: operation({
        tag: INVOICES,
        summary: 'Cancel an invoice without posted payments (final)',
        permissions: ['invoices.manage'],
        mutation: true,
        withId: true,
        body: CancelInvoiceRequestSchema,
        response: InvoiceDetailSchema,
        errors: {
          '409': 'CONFLICT (payments posted, already cancelled) or VERSION_CONFLICT',
          '422': 'VALIDATION_ERROR',
        },
      }),
    },
    '/invoices/{id}/payments': {
      post: withBody(
        operation({
          tag: INVOICES,
          summary: 'Record a payment (a credit to the customer); overpayment becomes credit',
          permissions: ['invoices.pay'],
          mutation: true,
          withId: true,
          response: InvoiceDetailSchema,
          status: '201',
          errors: {
            ...UPLOAD_ERRORS,
            '409': 'CONFLICT (invoice cancelled or paid in full, Idempotency-Key reused)',
          },
        }),
        multipartBody(
          FINANCE_FORM_FIELDS.payment,
          RecordPaymentRequestSchema,
          'Optional receipt (PDF, JPEG or PNG)',
          false,
        ),
        [IDEMPOTENCY_PARAMETER],
      ),
    },
  };
}
