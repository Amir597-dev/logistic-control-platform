import { z } from 'zod';

import { PaginationQuerySchema } from './common.js';
import {
  commaSeparatedFilter,
  DateOnlySchema,
  optionalText,
  requiredText,
  SearchSchema,
  VersionSchema,
} from './fields.js';
import { ExpenseTypeSystemKeySchema } from './master-data.js';
import {
  type OrderStatus,
  OrderStatusSchema,
  OrderSummarySchema,
  positiveDecimal,
} from './orders.js';

/**
 * Operation contracts (Phase 5; spec section 3.4 OPS 01-08, client
 * "Management > Operation"). An operation belongs to one order, is a Direct
 * Shipment or a Free Zone Shipment, records one expense in Djiboutian Francs
 * converted to USD with the saved rate, carries a document package and an
 * immutable File Number such as `BB-000001`.
 *
 * Rules confirmed for Phase 5 are recorded in ADR 0007: no drafts (an
 * operation is created and posted in one step with its PDF Invoice
 * Attachment), DJF only, corrections change the amount, Free Time and
 * remarks (and replace documents) as a new version. ADR 0014 adds the cost
 * details: the supplier's reference, who was paid, and a quantity and unit
 * cost from which the API calculates the amount.
 */

// ---------------------------------------------------------------------------
// Operation type and documents
// ---------------------------------------------------------------------------

export const OPERATION_TYPES = ['DIRECT_SHIPMENT', 'FREE_ZONE_SHIPMENT'] as const;
export type OperationType = (typeof OPERATION_TYPES)[number];
export const OperationTypeSchema = z.enum(OPERATION_TYPES, {
  error: 'Choose Direct Shipment or Free Zone Shipment',
});

export const OPERATION_TYPE_LABELS: Readonly<Record<OperationType, string>> = {
  DIRECT_SHIPMENT: 'Direct Shipment',
  FREE_ZONE_SHIPMENT: 'Free Zone Shipment',
};

/** The document package of an operation (spec OPS 04), in display order. */
export const DOCUMENT_CATEGORIES = [
  'INVOICE_ATTACHMENT',
  'COMMERCIAL_INVOICE',
  'PACKING_LIST',
  'CERTIFICATE_OF_ORIGIN',
] as const;
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];
export const DocumentCategorySchema = z.enum(DOCUMENT_CATEGORIES);

export const DOCUMENT_CATEGORY_LABELS: Readonly<Record<DocumentCategory, string>> = {
  INVOICE_ATTACHMENT: 'Invoice Attachment',
  COMMERCIAL_INVOICE: 'Commercial Invoice',
  PACKING_LIST: 'Packing List',
  CERTIFICATE_OF_ORIGIN: 'Certificate of Origin',
};

/** Only the Invoice Attachment is required; it is needed to create (post) an operation. */
export const REQUIRED_DOCUMENT_CATEGORY: DocumentCategory = 'INVOICE_ATTACHMENT';

/**
 * Multipart field name of each document category in upload requests
 * (`POST /operations`, `/operations/:id/documents`, `/operations/:id/corrections`).
 */
export const DOCUMENT_UPLOAD_FIELDS: Readonly<Record<DocumentCategory, string>> = {
  INVOICE_ATTACHMENT: 'invoiceAttachment',
  COMMERCIAL_INVOICE: 'commercialInvoice',
  PACKING_LIST: 'packingList',
  CERTIFICATE_OF_ORIGIN: 'certificateOfOrigin',
};

export function documentCategoryForField(field: string): DocumentCategory | undefined {
  return DOCUMENT_CATEGORIES.find((category) => DOCUMENT_UPLOAD_FIELDS[category] === field);
}

/** Multipart field holding the JSON body of a create request. */
export const OPERATION_FORM_FIELD = 'operation';
/** Multipart field holding the JSON body of a correction request. */
export const CORRECTION_FORM_FIELD = 'correction';

/** Only PDF files are accepted (spec section 7.6). */
export const ACCEPTED_DOCUMENT_TYPES = ['application/pdf', 'application/x-pdf'] as const;

/** Upload size limit when the API configuration does not say otherwise (STORAGE_MAX_UPLOAD_MB). */
export const DEFAULT_MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Status effect (spec OPS 07, ADR 0007)
// ---------------------------------------------------------------------------

/**
 * The statuses an order passes through when an operation is posted, oldest
 * first, without the current one:
 *  - the first operation moves a Pending order to Processing;
 *  - a No9 Approved operation moves the order to Goods in Freezone, through
 *    Processing when it is still Pending;
 *  - otherwise nothing changes. A Completed order takes no operations.
 * The API applies it when posting; the form shows it as the "Posting effect".
 */
export function operationStatusPath(
  current: OrderStatus,
  no9Approved: boolean,
): readonly OrderStatus[] {
  switch (current) {
    case 'PENDING':
      return no9Approved ? ['PROCESSING', 'GOODS_IN_FREEZONE'] : ['PROCESSING'];
    case 'PROCESSING':
      return no9Approved ? ['GOODS_IN_FREEZONE'] : [];
    case 'GOODS_IN_FREEZONE':
    case 'PARTIALLY_SHIPPED':
      return [];
    case 'COMPLETED':
      throw new Error('A Completed order takes no operations');
  }
}

/** Whether an order in this status takes new operations (ADR 0007). */
export function acceptsOperations(status: OrderStatus): boolean {
  return status !== 'COMPLETED';
}

// ---------------------------------------------------------------------------
// Field rules
// ---------------------------------------------------------------------------

/**
 * File Number: the customer's initials (2-5 capitals, ADR 0005) and a six
 * digit sequence per customer, e.g. `BB-000001`. Generated by the API.
 */
export const FILE_NUMBER_PATTERN = /^[A-Z]{2,5}-\d{6}$/;
export const MAX_FILE_SEQUENCE = 999_999;

export function formatFileNumber(initials: string, sequence: number): string {
  return `${initials}-${String(sequence).padStart(6, '0')}`;
}

/** How many units were paid for (ADR 0014); like every quantity, at most 4 decimals (ADR 0013). */
export const OperationQuantitySchema = positiveDecimal(4, '3');

/** The price of one unit in Djiboutian Francs (ADR 0007, ADR 0014), at most 2 decimal places. */
export const UnitCostDjfSchema = positiveDecimal(2, '88500');

export const MAX_SUPPLIER_REFERENCE_LENGTH = 100;
export const MAX_PAID_TO_LENGTH = 100;

/** Free Time in whole days, required for Delivery Order expenses (spec OPS 05). */
export const MAX_FREE_TIME_DAYS = 365;
export const FreeTimeDaysSchema = z
  .number({ error: 'Enter a whole number of days' })
  .int('Enter a whole number of days')
  .min(1, 'At least 1 day')
  .max(MAX_FREE_TIME_DAYS, `At most ${String(MAX_FREE_TIME_DAYS)} days`);

const optionalFreeTime = FreeTimeDaysSchema.nullable().optional();

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

/**
 * New operation, sent as the `operation` field of a multipart request with
 * the PDF documents (at least the Invoice Attachment). Created and posted in
 * one step (ADR 0007); the File Number, rate, amounts and creator come from
 * the API.
 */
export const CreateOperationRequestSchema = z.strictObject({
  orderId: z.uuid('Select an order'),
  operationType: OperationTypeSchema,
  operationDate: DateOnlySchema,
  expenseTypeId: z.uuid('Select an expense type'),
  paidByEmployeeId: z.uuid('Select the employee who paid'),
  /** Required when the expense type is Delivery Order, refused otherwise. */
  freeTimeDays: optionalFreeTime,
  /** The supplier's invoice number (ADR 0014). */
  supplierReference: requiredText(MAX_SUPPLIER_REFERENCE_LENGTH),
  /** Who received the money, for example the port or a shipping line. */
  paidTo: optionalText(MAX_PAID_TO_LENGTH),
  /** The API calculates the amount: quantity × unit cost, rounded to cents. */
  quantity: OperationQuantitySchema,
  unitCostDjf: UnitCostDjfSchema,
  remarks: optionalText(1000, { multiline: true }),
});
export type CreateOperationRequest = z.input<typeof CreateOperationRequestSchema>;
export type CreateOperationCommand = z.output<typeof CreateOperationRequestSchema>;

/**
 * Correction of a posted operation (spec OPS 08; ADR 0007), sent as the
 * `correction` field of a multipart request, optionally with replacement
 * documents. Creates the next version with the reason; the File Number,
 * type, date, Expense Type and saved rate never change. The body states every
 * correctable value: an optional one left out is saved as empty.
 */
export const CorrectOperationRequestSchema = z.strictObject({
  version: VersionSchema,
  reason: requiredText(500),
  /** Empty only while the operation has none: one posted before ADR 0014. */
  supplierReference: optionalText(MAX_SUPPLIER_REFERENCE_LENGTH),
  paidTo: optionalText(MAX_PAID_TO_LENGTH),
  quantity: OperationQuantitySchema,
  unitCostDjf: UnitCostDjfSchema,
  freeTimeDays: optionalFreeTime,
  remarks: optionalText(1000, { multiline: true }),
});
export type CorrectOperationRequest = z.input<typeof CorrectOperationRequestSchema>;
export type CorrectOperationCommand = z.output<typeof CorrectOperationRequestSchema>;

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

const userRef = z.object({ id: z.uuid(), displayName: z.string() });

/** The order an operation belongs to, as the order bar of the screens shows it. */
export const OperationOrderSchema = OrderSummarySchema.pick({
  id: true,
  orderNumber: true,
  orderDate: true,
  status: true,
  shipmentType: true,
  customer: true,
  goodsDescription: true,
  bulk: true,
  containerPlan: true,
}).extend({
  /** False once the order is Completed: it takes no new operations (ADR 0007). */
  acceptsOperations: z.boolean(),
});
export type OperationOrder = z.infer<typeof OperationOrderSchema>;

/** An order in the picker, with the container number that matched the search, if one did. */
export const OperationOrderMatchSchema = OperationOrderSchema.extend({
  matchedContainer: z.string().nullable(),
});
export type OperationOrderMatch = z.infer<typeof OperationOrderMatchSchema>;

export const OperationExpenseTypeRefSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  systemKey: ExpenseTypeSystemKeySchema.nullable(),
});
export type OperationExpenseTypeRef = z.infer<typeof OperationExpenseTypeRefSchema>;

export const OperationEmployeeRefSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  fullName: z.string(),
});
export type OperationEmployeeRef = z.infer<typeof OperationEmployeeRefSchema>;

/** One stored document. A replaced document stays downloadable as history. */
export const OperationDocumentSchema = z.object({
  id: z.uuid(),
  category: DocumentCategorySchema,
  /** Display name as uploaded; never used as a storage path. */
  fileName: z.string(),
  sizeBytes: z.number().int(),
  /** SHA-256 of the content, hexadecimal. */
  sha256: z.string(),
  uploadedAt: z.iso.datetime(),
  uploadedBy: userRef,
  /** The operation version that added the document (1 for the original package). */
  operationVersion: z.number().int(),
  replacedAt: z.iso.datetime().nullable(),
});
export type OperationDocument = z.infer<typeof OperationDocumentSchema>;

/** How complete the document package is, for list columns ("2/4, Invoice PDF ready"). */
export const DocumentPackageSchema = z.object({
  uploaded: z.number().int(),
  total: z.number().int(),
  invoiceReady: z.boolean(),
});
export type DocumentPackage = z.infer<typeof DocumentPackageSchema>;

/** The order status before and after the operation was posted (spec OPS 07). */
export const OperationStatusEffectSchema = z.object({
  from: OrderStatusSchema,
  to: OrderStatusSchema,
  changedAt: z.iso.datetime(),
});
export type OperationStatusEffect = z.infer<typeof OperationStatusEffectSchema>;

/** The cost details of an operation or of one of its versions (ADR 0014). */
const costDetailFields = {
  /** The supplier's invoice number; null on operations posted before it was recorded. */
  supplierReference: z.string().nullable(),
  /** Who received the money. */
  paidTo: z.string().nullable(),
  quantity: z.string(),
  unitCostDjf: z.string(),
};

/** One version of the correctable fields: version 1 as posted, then each correction. */
export const OperationVersionSchema = z.object({
  version: z.number().int(),
  ...costDetailFields,
  /** quantity × unitCostDjf, rounded to cents. */
  amountDjf: z.string(),
  unitsPerUsd: z.string(),
  amountUsd: z.string(),
  freeTimeDays: z.number().int().nullable(),
  remarks: z.string().nullable(),
  /** Null for version 1; the correction reason otherwise. */
  reason: z.string().nullable(),
  createdAt: z.iso.datetime(),
  createdBy: userRef,
});
export type OperationVersion = z.infer<typeof OperationVersionSchema>;

export const OperationSummarySchema = z.object({
  id: z.uuid(),
  fileNumber: z.string(),
  order: z.object({ id: z.uuid(), orderNumber: z.string(), status: OrderStatusSchema }),
  customer: z.object({ id: z.uuid(), code: z.string(), companyName: z.string() }),
  operationType: OperationTypeSchema,
  operationDate: DateOnlySchema,
  expenseType: OperationExpenseTypeRefSchema,
  ...costDetailFields,
  /** quantity × unitCostDjf, rounded to cents. */
  amountDjf: z.string(),
  /** DJF per 1 USD in force on the operation date, saved with the operation. */
  unitsPerUsd: z.string(),
  amountUsd: z.string(),
  freeTimeDays: z.number().int().nullable(),
  paidBy: OperationEmployeeRefSchema,
  documents: DocumentPackageSchema,
  createdAt: z.iso.datetime(),
  createdBy: userRef,
  /** 1 as posted; each correction adds one. */
  version: z.number().int(),
  updatedAt: z.iso.datetime(),
});
export type OperationSummary = z.infer<typeof OperationSummarySchema>;

export const OperationDetailSchema = OperationSummarySchema.extend({
  order: OperationOrderSchema,
  remarks: z.string().nullable(),
  /** The effective date of the DJF rate that was applied. */
  rateEffectiveDate: DateOnlySchema,
  /** Null when posting the operation did not change the order status. */
  statusEffect: OperationStatusEffectSchema.nullable(),
  /** The documents in force, in {@link DOCUMENT_CATEGORIES} order. */
  documents: z.array(OperationDocumentSchema),
  documentPackage: DocumentPackageSchema,
  /** Replaced documents, newest first. */
  documentHistory: z.array(OperationDocumentSchema),
  /** Oldest first. */
  versions: z.array(OperationVersionSchema),
});
export type OperationDetail = z.infer<typeof OperationDetailSchema>;

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export const OPERATION_SORT_FIELDS = ['operationDate', 'fileNumber', 'createdAt'] as const;
export type OperationSortField = (typeof OPERATION_SORT_FIELDS)[number];

/**
 * Operation list: usually the operations of one order (spec OPS 01, "the
 * operations table under the selected order"). Dates are inclusive `from`
 * and exclusive `to` (spec 7.4). The search matches the File Number, the
 * supplier reference, the expense type, the order number, its container
 * numbers, the customer and the remarks.
 */
export const OperationListQuerySchema = PaginationQuerySchema.extend({
  orderId: z.uuid().optional(),
  search: SearchSchema,
  operationType: OperationTypeSchema.optional(),
  expenseTypeId: commaSeparatedFilter(z.uuid(), 50),
  from: DateOnlySchema.optional(),
  to: DateOnlySchema.optional(),
  sort: z.enum(OPERATION_SORT_FIELDS).default('operationDate'),
  order: z.enum(['asc', 'desc']).default('desc'),
})
  .strict()
  .refine((query) => !query.from || !query.to || query.from < query.to, {
    error: 'The end date must be after the start date',
    path: ['to'],
  });
export type OperationListQuery = z.infer<typeof OperationListQuerySchema>;

/** Orders to pick on the operation screens. */
export const OperationOrderOptionsQuerySchema = z.strictObject({
  search: SearchSchema,
  /** `open` (default): orders that take new operations; `all` also Completed ones. */
  scope: z.enum(['open', 'all']).default('open'),
});
export type OperationOrderOptionsQuery = z.infer<typeof OperationOrderOptionsQuerySchema>;

/** The most options returned by the option endpoints; a search narrows the choice. */
export const MAX_OPERATION_OPTIONS = 50;

/** Employees to choose as "Paid by" (active only). */
export const OperationEmployeeOptionsQuerySchema = z.strictObject({ search: SearchSchema });
export type OperationEmployeeOptionsQuery = z.infer<typeof OperationEmployeeOptionsQuerySchema>;

export const OperationExpenseTypeOptionSchema = OperationExpenseTypeRefSchema.extend({
  defaultValueUsd: z.string().nullable(),
});
export type OperationExpenseTypeOption = z.infer<typeof OperationExpenseTypeOptionSchema>;

/** What the new-operation form starts from. */
export const OperationFormDefaultsSchema = z.object({
  /** The signed-in user's employee when active, the default "Paid by". */
  paidBy: OperationEmployeeRefSchema.nullable(),
  /** Per-file upload limit of this deployment. */
  maxUploadBytes: z.number().int(),
});
export type OperationFormDefaults = z.infer<typeof OperationFormDefaultsSchema>;

/** The most Paid to suggestions returned; typing narrows them. */
export const MAX_PAID_TO_SUGGESTIONS = 20;

/** Names used before as "Paid to" (free text, no master list; ADR 0014). */
export const PaidToSuggestionsQuerySchema = z.strictObject({ search: SearchSchema });
export type PaidToSuggestionsQuery = z.infer<typeof PaidToSuggestionsQuerySchema>;

/** The most operations named in the warning about a supplier reference used before. */
export const MAX_REFERENCE_MATCHES = 5;

/**
 * Operations that already carry a supplier reference, ignoring letter case.
 * The forms warn with them; the same reference may still be saved (ADR 0014).
 */
export const ReferenceMatchesQuerySchema = z.strictObject({
  reference: requiredText(MAX_SUPPLIER_REFERENCE_LENGTH),
  /** The operation being corrected, which does not count as a match. */
  excludeId: z.uuid('Invalid identifier').optional(),
});
export type ReferenceMatchesQuery = z.infer<typeof ReferenceMatchesQuerySchema>;

export const ReferenceMatchSchema = z.object({
  id: z.uuid(),
  fileNumber: z.string(),
  orderNumber: z.string(),
  paidTo: z.string().nullable(),
});
export type ReferenceMatch = z.infer<typeof ReferenceMatchSchema>;

export const ReferenceMatchesSchema = z.object({
  /** All operations with the reference; `matches` holds the newest of them. */
  total: z.number().int(),
  matches: z.array(ReferenceMatchSchema),
});
export type ReferenceMatches = z.infer<typeof ReferenceMatchesSchema>;

/**
 * The DJF rate in force on a date, and the DJF amount and USD value of a
 * quantity at a unit cost, as the API will calculate them when the operation
 * is posted. The amounts need both the quantity and the unit cost.
 */
export const OperationConversionQuerySchema = z.strictObject({
  operationDate: DateOnlySchema,
  quantity: OperationQuantitySchema.optional(),
  unitCostDjf: UnitCostDjfSchema.optional(),
});
export type OperationConversionQuery = z.infer<typeof OperationConversionQuerySchema>;

export const OperationConversionSchema = z.object({
  operationDate: DateOnlySchema,
  /** Null when no DJF rate was in force on the date: the operation cannot be posted. */
  rate: z.object({ unitsPerUsd: z.string(), effectiveDate: DateOnlySchema }).nullable(),
  amountDjf: z.string().nullable(),
  amountUsd: z.string().nullable(),
});
export type OperationConversion = z.infer<typeof OperationConversionSchema>;

/** Path of one stored document: `/operations/:id/documents/:documentId/content`. */
export const OperationDocumentParamsSchema = z.strictObject({
  id: z.uuid('Invalid identifier'),
  documentId: z.uuid('Invalid identifier'),
});
export type OperationDocumentParams = z.infer<typeof OperationDocumentParamsSchema>;

/** `attachment` (default) downloads the PDF; `inline` opens it in the browser's viewer. */
export const DocumentContentQuerySchema = z.strictObject({
  disposition: z.enum(['attachment', 'inline']).default('attachment'),
});
export type DocumentContentQuery = z.infer<typeof DocumentContentQuerySchema>;

/** What a correction to this quantity and unit cost would record, using the operation's saved rate. */
export const CorrectionPreviewQuerySchema = z.strictObject({
  quantity: OperationQuantitySchema,
  unitCostDjf: UnitCostDjfSchema,
});
export type CorrectionPreviewQuery = z.infer<typeof CorrectionPreviewQuerySchema>;

export const CorrectionPreviewSchema = z.object({
  unitsPerUsd: z.string(),
  amountDjf: z.string(),
  amountUsd: z.string(),
  /** New minus current version; negative for a decrease. */
  differenceDjf: z.string(),
  differenceUsd: z.string(),
});
export type CorrectionPreview = z.infer<typeof CorrectionPreviewSchema>;
