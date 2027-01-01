import { z } from 'zod';

import { PaginationQuerySchema } from './common.js';
import {
  collapseWhitespace,
  commaSeparatedFilter,
  DateOnlySchema,
  optionalText,
  RecordStatusFilterSchema,
  requiredText,
  SearchSchema,
  VersionSchema,
} from './fields.js';
import { OrderChargeKindSchema } from './master-data.js';

/**
 * Order contracts (Phase 4; spec section 3.3, client "New > Order"). An order
 * is identified by its manually entered Bill of Lading number, belongs to one
 * customer and one agent, and is either a bulk shipment (quantity and weight)
 * or a container shipment (planned 20-foot and 40-foot quantities plus the
 * actual containers). Saving an order charges the File Cost and the Service
 * Charge automatically (client decisions 2026-12-08, ADR 0005).
 *
 * Rules confirmed for Phase 4 are recorded in ADR 0006.
 */

// ---------------------------------------------------------------------------
// Status (spec section 5.1)
// ---------------------------------------------------------------------------

export const ORDER_STATUSES = [
  'PENDING',
  'PROCESSING',
  'GOODS_IN_FREEZONE',
  'PARTIALLY_SHIPPED',
  'COMPLETED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const OrderStatusSchema = z.enum(ORDER_STATUSES);

export const ORDER_STATUS_LABELS: Readonly<Record<OrderStatus, string>> = {
  PENDING: 'Pending',
  PROCESSING: 'Processing',
  GOODS_IN_FREEZONE: 'Goods in Freezone',
  PARTIALLY_SHIPPED: 'Partially Shipped',
  COMPLETED: 'Completed',
};

/** Incomplete orders: every status but Completed (client dashboard; spec REP 02). */
export function isOpenOrderStatus(status: OrderStatus): boolean {
  return status !== 'COMPLETED';
}

// ---------------------------------------------------------------------------
// Category (client request 6; ADR 0016)
// ---------------------------------------------------------------------------

/**
 * What kind of file the order is. Required on new orders; orders created
 * before categories existed have none ("Not set") until one is chosen.
 */
export const ORDER_CATEGORIES = ['LOCAL', 'IMPORT', 'MULTIMODAL', 'EXPORT', 'TRANSPORT'] as const;
export type OrderCategory = (typeof ORDER_CATEGORIES)[number];
const SELECT_CATEGORY = 'Select a category';
export const OrderCategorySchema = z.enum(ORDER_CATEGORIES, { error: SELECT_CATEGORY });

export const ORDER_CATEGORY_LABELS: Readonly<Record<OrderCategory, string>> = {
  LOCAL: 'Local',
  IMPORT: 'Import',
  MULTIMODAL: 'Multimodal',
  EXPORT: 'Export',
  TRANSPORT: 'Transport',
};

/** The short codes the client's staff use. */
export const ORDER_CATEGORY_CODES: Readonly<Record<OrderCategory, string>> = {
  LOCAL: 'LOC',
  IMPORT: 'IMP',
  MULTIMODAL: 'ATD',
  EXPORT: 'EXP',
  TRANSPORT: 'TR',
};

/** Shown for an order without a category or an export order without an answer. */
export const NOT_SET_LABEL = 'Not set';

/** Fields that belong to one category only; all optional. */
export const ORDER_CATEGORY_FIELDS = [
  'atdRtaOperation',
  'eslOperation',
  'partialShipment',
] as const;
export type OrderCategoryField = (typeof ORDER_CATEGORY_FIELDS)[number];

export const ORDER_CATEGORY_FIELD_LABELS: Readonly<Record<OrderCategoryField, string>> = {
  atdRtaOperation: 'ATD/RTA Operation',
  eslOperation: 'ESL Operation',
  partialShipment: 'Partial Shipment',
};

/** The category each field belongs to; every other category refuses it. */
export const ORDER_CATEGORY_FIELD_OWNER: Readonly<Record<OrderCategoryField, OrderCategory>> = {
  atdRtaOperation: 'MULTIMODAL',
  eslOperation: 'MULTIMODAL',
  partialShipment: 'EXPORT',
};

export const MAX_CATEGORY_TEXT = 100;

/**
 * Fields that hold a value although the order's category does not have them,
 * with the message to show. `false` is a value (an answered "No").
 */
export function misplacedCategoryFields(
  order: { readonly category: OrderCategory | null } & {
    readonly [field in OrderCategoryField]?: string | boolean | null;
  },
): { readonly field: OrderCategoryField; readonly message: string }[] {
  return ORDER_CATEGORY_FIELDS.filter(
    (field) =>
      (order[field] ?? null) !== null && order.category !== ORDER_CATEGORY_FIELD_OWNER[field],
  ).map((field) => ({
    field,
    message: `Only for ${ORDER_CATEGORY_LABELS[ORDER_CATEGORY_FIELD_OWNER[field]]} orders`,
  }));
}

/** The list filter's value for orders without a category. */
export const ORDER_CATEGORY_NOT_SET = 'NOT_SET';
export const ORDER_CATEGORY_FILTERS = [...ORDER_CATEGORIES, ORDER_CATEGORY_NOT_SET] as const;
export type OrderCategoryFilter = (typeof ORDER_CATEGORY_FILTERS)[number];

// ---------------------------------------------------------------------------
// Shipment
// ---------------------------------------------------------------------------

export const SHIPMENT_TYPES = ['BULK', 'CONTAINER'] as const;
export type ShipmentType = (typeof SHIPMENT_TYPES)[number];
export const ShipmentTypeSchema = z.enum(SHIPMENT_TYPES);

export const SHIPMENT_TYPE_LABELS: Readonly<Record<ShipmentType, string>> = {
  BULK: 'Bulk',
  CONTAINER: 'Container',
};

/** Only 20-foot and 40-foot containers exist (spec ORD 05). */
export const CONTAINER_SIZES = ['FT20', 'FT40'] as const;
export type ContainerSize = (typeof CONTAINER_SIZES)[number];
export const ContainerSizeSchema = z.enum(CONTAINER_SIZES);

export const CONTAINER_SIZE_LABELS: Readonly<Record<ContainerSize, string>> = {
  FT20: '20 ft',
  FT40: '40 ft',
};

/**
 * Units of a bulk order's quantity (ADR 0006). The weight is always in metric
 * tons, because it is the basis of the per-ton Service Charge.
 */
export const BULK_QUANTITY_UNITS = ['MT', 'BAG', 'PIECE', 'UNIT'] as const;
export type BulkQuantityUnit = (typeof BULK_QUANTITY_UNITS)[number];
export const BulkQuantityUnitSchema = z.enum(BULK_QUANTITY_UNITS);

export const BULK_QUANTITY_UNIT_LABELS: Readonly<Record<BulkQuantityUnit, string>> = {
  MT: 'MT',
  BAG: 'Bags',
  PIECE: 'Pieces',
  UNIT: 'Units',
};

/** At most this many containers of each size may be planned on one order. */
export const MAX_PLANNED_CONTAINERS = 500;

// ---------------------------------------------------------------------------
// Field rules
// ---------------------------------------------------------------------------

/**
 * Bill of Lading / Order Number as entered (spec ORD 01). Stored trimmed,
 * with single spaces and in capitals, so "bl-dj 1" and "BL-DJ  1" are the
 * same number; unique across all orders.
 */
export const ORDER_NUMBER_PATTERN = /^[A-Z0-9][A-Z0-9 ./_-]{1,48}[A-Z0-9]$/;

export function normalizeOrderNumber(value: string): string {
  return collapseWhitespace(value).toUpperCase();
}

export const OrderNumberSchema = z
  .string({ error: 'Required' })
  .transform(normalizeOrderNumber)
  .pipe(
    z
      .string()
      .min(1, 'Required')
      .regex(
        ORDER_NUMBER_PATTERN,
        'Use 3 to 50 letters or digits; spaces, dashes, slashes, dots and underscores are allowed inside',
      ),
  );

/**
 * Container numbers are free text (ADR 0006): 4 to 20 letters, digits,
 * dashes or spaces, stored in capitals as entered. Two numbers are the same
 * container when their letters and digits match ("MSCU-663201-4" and
 * "MSCU 6632014"), which is what {@link containerNumberKey} returns.
 */
export const CONTAINER_NUMBER_PATTERN = /^[A-Z0-9][A-Z0-9 -]{2,18}[A-Z0-9]$/;

export function containerNumberKey(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export const ContainerNumberSchema = z
  .string({ error: 'Required' })
  .transform((value) => collapseWhitespace(value).toUpperCase())
  .pipe(
    z
      .string()
      .min(1, 'Required')
      .regex(CONTAINER_NUMBER_PATTERN, 'Use 4 to 20 letters, digits, dashes or spaces')
      .refine((value) => containerNumberKey(value).length >= 4, 'Use at least 4 letters or digits'),
  );

/**
 * A strictly positive decimal entered as text, with at most `decimals`
 * significant fraction digits and 15 integer digits. Trailing zeros up to 4
 * decimals are accepted, so a value the API sent ("250.0000") can be sent
 * back as is (ADR 0013). Thousands separators typed by the user ("18,500")
 * are removed.
 */
export function positiveDecimal(decimals: number, example: string) {
  const zeros = Math.max(0, 4 - decimals);
  const pattern = new RegExp(
    `^(0|[1-9]\\d{0,14})(\\.\\d{1,${String(decimals)}}0{0,${String(zeros)}})?$`,
  );
  return z
    .string({ error: 'Required' })
    .transform((value) => value.trim().replace(/,/g, ''))
    .pipe(
      z
        .string()
        .min(1, 'Required')
        .regex(
          pattern,
          `Enter a number with at most ${String(decimals)} decimal places, for example ${example}`,
        )
        .refine((value) => /[1-9]/.test(value), 'Must be greater than zero'),
    );
}

/** Bulk quantity in its unit; NUMERIC(19,4). */
export const BulkQuantitySchema = positiveDecimal(4, '1000');
/** Bulk weight in metric tons, to 3 decimals and never rounded (ADR 0005). */
export const WeightTonsSchema = positiveDecimal(3, '1000.5');
/** Container weight in kilograms. */
export const WeightKgSchema = positiveDecimal(4, '18500');

const plannedCount = z
  .number({ error: 'Enter a whole number' })
  .int('Enter a whole number')
  .min(0, 'Cannot be negative')
  .max(MAX_PLANNED_CONTAINERS, `At most ${String(MAX_PLANNED_CONTAINERS)}`);

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

export const BulkDetailsSchema = z.strictObject({
  quantity: BulkQuantitySchema,
  quantityUnit: BulkQuantityUnitSchema,
  weightTons: WeightTonsSchema,
});
export type BulkDetails = z.output<typeof BulkDetailsSchema>;

export const ContainerPlanSchema = z.strictObject({
  planned20ft: plannedCount,
  planned40ft: plannedCount,
});
export type ContainerPlan = z.output<typeof ContainerPlanSchema>;

/**
 * One actual container. On update, `id` identifies a container already on
 * the order; a container without `id` is added, and an existing one left out
 * of the list is removed (its history is kept).
 */
export const ContainerInputSchema = z.strictObject({
  id: z.uuid('Invalid identifier').optional(),
  containerNumber: ContainerNumberSchema,
  sealNumber: requiredText(40),
  size: ContainerSizeSchema,
  weightKg: WeightKgSchema,
});
export type ContainerInput = z.output<typeof ContainerInputSchema>;

const orderFields = {
  orderNumber: OrderNumberSchema,
  orderDate: DateOnlySchema,
  customerId: z.uuid('Select a customer'),
  agentId: z.uuid('Select an agent'),
  goodsDescription: requiredText(300),
  remarks: optionalText(1000, { multiline: true }),
  /** Multimodal orders only (ADR 0016). */
  atdRtaOperation: optionalText(MAX_CATEGORY_TEXT),
  eslOperation: optionalText(MAX_CATEGORY_TEXT),
  /** Export orders only: yes, no, or null while not answered. */
  partialShipment: z.boolean({ error: 'Choose Yes or No' }).nullish(),
};

/** A new order has a category. */
const newOrderFields = { ...orderFields, category: OrderCategorySchema };

/**
 * `null` keeps an order without a category as it is. A category that is set
 * can change but not be cleared; the API checks that against the saved order.
 */
const savedOrderFields = {
  version: VersionSchema,
  ...orderFields,
  category: OrderCategorySchema.nullable(),
};

const bulkShipment = {
  shipmentType: z.literal('BULK'),
  bulk: BulkDetailsSchema,
};

const containerShipment = {
  shipmentType: z.literal('CONTAINER'),
  containerPlan: ContainerPlanSchema,
  /** Containers may be recorded later, up to the plan of each size (ADR 0006). */
  containers: z
    .array(ContainerInputSchema)
    .max(2 * MAX_PLANNED_CONTAINERS)
    .default([]),
};

interface ContainerShipmentShape {
  readonly shipmentType: 'CONTAINER';
  readonly containerPlan: ContainerPlan;
  readonly containers: readonly ContainerInput[];
}

/**
 * Rules across fields of a container shipment (spec ORD 05): at least one
 * container planned, no more actual containers of a size than planned, the
 * same container never twice and an existing container listed once.
 */
function checkContainerShipment(value: ContainerShipmentShape, ctx: z.RefinementCtx): void {
  const { planned20ft, planned40ft } = value.containerPlan;
  if (planned20ft + planned40ft === 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['containerPlan', 'planned20ft'],
      message: 'Plan at least one container',
    });
  }
  const counts: Record<ContainerSize, number> = { FT20: 0, FT40: 0 };
  const planned: Record<ContainerSize, number> = { FT20: planned20ft, FT40: planned40ft };
  const seenNumbers = new Map<string, number>();
  const seenIds = new Set<string>();
  value.containers.forEach((container, index) => {
    counts[container.size] += 1;
    if (counts[container.size] > planned[container.size]) {
      ctx.addIssue({
        code: 'custom',
        path: ['containers', index, 'size'],
        message: `More ${CONTAINER_SIZE_LABELS[container.size]} containers than planned`,
      });
    }
    const key = containerNumberKey(container.containerNumber);
    const first = seenNumbers.get(key);
    if (first === undefined) seenNumbers.set(key, index);
    else {
      ctx.addIssue({
        code: 'custom',
        path: ['containers', index, 'containerNumber'],
        message: `Already entered in row ${String(first + 1)}`,
      });
    }
    if (container.id !== undefined) {
      if (seenIds.has(container.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['containers', index, 'id'],
          message: 'This container is listed twice',
        });
      }
      seenIds.add(container.id);
    }
  });
}

/** Each category accepts only its own fields (ADR 0016). */
function checkCategoryFields(
  value: Parameters<typeof misplacedCategoryFields>[0],
  ctx: z.RefinementCtx,
): void {
  for (const { field, message } of misplacedCategoryFields(value)) {
    ctx.addIssue({ code: 'custom', path: [field], message });
  }
}

/**
 * New order. The shipment type decides which detail structure is accepted:
 * sending bulk details with a container order (or the reverse) is rejected
 * (spec ORD 03). The status always starts as Pending.
 */
export const CreateOrderRequestSchema = z
  .discriminatedUnion(
    'shipmentType',
    [
      z.strictObject({ ...newOrderFields, ...bulkShipment }),
      z.strictObject({ ...newOrderFields, ...containerShipment }),
    ],
    { error: 'Choose Bulk or Container' },
  )
  .superRefine((value, ctx) => {
    checkCategoryFields(value, ctx);
    if (value.shipmentType === 'CONTAINER') checkContainerShipment(value, ctx);
  });
export type CreateOrderRequest = z.input<typeof CreateOrderRequestSchema>;
export type CreateOrderCommand = z.output<typeof CreateOrderRequestSchema>;

/**
 * Saves the whole order as edited, with the `version` that was read (spec
 * ORD 09). What may change depends on the status (ADR 0006): the order
 * number, customer and shipment type only while Pending; nothing once
 * Completed. Category fields left out are cleared, as remarks are.
 */
export const UpdateOrderRequestSchema = z
  .discriminatedUnion(
    'shipmentType',
    [
      z.strictObject({ ...savedOrderFields, ...bulkShipment }),
      z.strictObject({ ...savedOrderFields, ...containerShipment }),
    ],
    { error: 'Choose Bulk or Container' },
  )
  .superRefine((value, ctx) => {
    checkCategoryFields(value, ctx);
    if (value.shipmentType === 'CONTAINER') checkContainerShipment(value, ctx);
  });
export type UpdateOrderRequest = z.input<typeof UpdateOrderRequestSchema>;
export type UpdateOrderCommand = z.output<typeof UpdateOrderRequestSchema>;

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

const userRef = z.object({ id: z.uuid(), displayName: z.string() });

export const OrderCustomerRefSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  customerName: z.string(),
  companyName: z.string(),
});
export type OrderCustomerRef = z.infer<typeof OrderCustomerRefSchema>;

export const OrderAgentRefSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
});
export type OrderAgentRef = z.infer<typeof OrderAgentRefSchema>;

/** One automatic charge line in force on the order (or in a preview). */
export const OrderChargeLineSchema = z.object({
  kind: OrderChargeKindSchema,
  /** 1 for File Cost; containers per size; tons of bulk weight. */
  quantity: z.string(),
  rateUsd: z.string(),
  amountUsd: z.string(),
  /** The effective date of the charge rate that was applied. */
  rateEffectiveDate: DateOnlySchema,
});
export type OrderChargeLine = z.infer<typeof OrderChargeLineSchema>;

export const OrderChargesSchema = z.object({
  lines: z.array(OrderChargeLineSchema),
  totalUsd: z.string(),
});
export type OrderCharges = z.infer<typeof OrderChargesSchema>;

/**
 * Planned, shipped and remaining amounts: containers for a container order,
 * the bulk quantity in its unit for a bulk order. Shipped amounts are those
 * of committed (not reversed) waybills (Phase 6).
 */
export const ShipmentProgressSchema = z.object({
  unit: z.union([z.literal('CONTAINER'), BulkQuantityUnitSchema]),
  planned: z.string(),
  shipped: z.string(),
  remaining: z.string(),
});
export type ShipmentProgress = z.infer<typeof ShipmentProgressSchema>;

export const OrderSummarySchema = z.object({
  id: z.uuid(),
  orderNumber: z.string(),
  orderDate: DateOnlySchema,
  status: OrderStatusSchema,
  /** Null on orders created before categories existed ("Not set"). */
  category: z.enum(ORDER_CATEGORIES).nullable(),
  shipmentType: ShipmentTypeSchema,
  customer: OrderCustomerRefSchema,
  agent: OrderAgentRefSchema,
  goodsDescription: z.string(),
  /** Bulk orders only. */
  bulk: z
    .object({ quantity: z.string(), quantityUnit: BulkQuantityUnitSchema, weightTons: z.string() })
    .nullable(),
  /** Container orders only. */
  containerPlan: z
    .object({ planned20ft: z.number().int(), planned40ft: z.number().int() })
    .nullable(),
  progress: ShipmentProgressSchema,
  chargesTotalUsd: z.string(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  version: z.number().int(),
});
export type OrderSummary = z.infer<typeof OrderSummarySchema>;

export const OrderContainerSchema = z.object({
  id: z.uuid(),
  containerNumber: z.string(),
  sealNumber: z.string(),
  size: ContainerSizeSchema,
  weightKg: z.string(),
  /**
   * The committed waybill carrying the container (Phase 6); null while it is
   * available. A container on a waybill cannot be changed or removed.
   */
  waybillNumber: z.string().nullable(),
  waybillId: z.uuid().nullable(),
});
export type OrderContainer = z.infer<typeof OrderContainerSchema>;

export const OrderStatusChangeSchema = z.object({
  fromStatus: OrderStatusSchema.nullable(),
  toStatus: OrderStatusSchema,
  changedAt: z.iso.datetime(),
  changedBy: userRef.nullable(),
  reason: z.string().nullable(),
});
export type OrderStatusChange = z.infer<typeof OrderStatusChangeSchema>;

/**
 * What an update may change in the order's current status (ADR 0006): the
 * API decides, the web form only follows. A Completed order is locked.
 */
export const OrderEditRulesSchema = z.object({
  /** False once the order is Completed: nothing may change. */
  order: z.boolean(),
  /** The order number, customer and shipment type: only while Pending. */
  orderNumber: z.boolean(),
  customer: z.boolean(),
  shipmentType: z.boolean(),
  /**
   * The planned container counts and the bulk quantity and unit: locked once a
   * committed waybill ships part of the order (ADR 0008).
   */
  shipmentTotals: z.boolean(),
});
export type OrderEditRules = z.infer<typeof OrderEditRulesSchema>;

export const OrderDetailSchema = OrderSummarySchema.extend({
  remarks: z.string().nullable(),
  atdRtaOperation: z.string().nullable(),
  eslOperation: z.string().nullable(),
  /** Null while not answered, which is not the same as No. */
  partialShipment: z.boolean().nullable(),
  editable: OrderEditRulesSchema,
  containers: z.array(OrderContainerSchema),
  charges: OrderChargesSchema,
  /** Oldest first. */
  statusHistory: z.array(OrderStatusChangeSchema),
  createdBy: userRef,
  /** Who saved the current version, shown when an edit meets a newer version. */
  updatedBy: userRef,
});
export type OrderDetail = z.infer<typeof OrderDetailSchema>;

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export const ORDER_SORT_FIELDS = ['orderDate', 'orderNumber', 'createdAt'] as const;
export type OrderSortField = (typeof ORDER_SORT_FIELDS)[number];

/**
 * Order list (spec ORD 07): Bill of Lading, customer, agent, status, date,
 * category and shipment type filters can be combined. Dates are inclusive `from` and
 * exclusive `to` (spec 7.4). The search matches the order number, goods,
 * customer code, name and company, agent name and container numbers.
 */
export const OrderListQuerySchema = PaginationQuerySchema.extend({
  search: SearchSchema,
  status: commaSeparatedFilter(OrderStatusSchema, ORDER_STATUSES.length),
  category: commaSeparatedFilter(z.enum(ORDER_CATEGORY_FILTERS), ORDER_CATEGORY_FILTERS.length),
  shipmentType: ShipmentTypeSchema.optional(),
  customerId: z.uuid().optional(),
  agentId: commaSeparatedFilter(z.uuid(), 50),
  from: DateOnlySchema.optional(),
  to: DateOnlySchema.optional(),
  sort: z.enum(ORDER_SORT_FIELDS).default('orderDate'),
  order: z.enum(['asc', 'desc']).default('desc'),
})
  .strict()
  .refine((query) => !query.from || !query.to || query.from < query.to, {
    error: 'The end date must be after the start date',
    path: ['to'],
  });
export type OrderListQuery = z.infer<typeof OrderListQuerySchema>;

/** Whether an order number is free, for the form's early warning (the save checks again). */
export const OrderNumberAvailabilityQuerySchema = z.strictObject({
  orderNumber: OrderNumberSchema,
  /** The order being edited, which may keep its own number. */
  exceptId: z.uuid().optional(),
});
export type OrderNumberAvailabilityQuery = z.infer<typeof OrderNumberAvailabilityQuerySchema>;

export const OrderNumberAvailabilitySchema = z.object({
  orderNumber: z.string(),
  available: z.boolean(),
});
export type OrderNumberAvailability = z.infer<typeof OrderNumberAvailabilitySchema>;

/**
 * The charges an order would receive, calculated by the API with the rates in
 * force on the order date (spec section 7.3 "charges preview"). Missing plan
 * counts count as zero and a missing weight adds no bulk line.
 */
export const OrderChargePreviewQuerySchema = z.strictObject({
  orderDate: DateOnlySchema,
  shipmentType: ShipmentTypeSchema,
  planned20ft: z.coerce.number().pipe(plannedCount).optional(),
  planned40ft: z.coerce.number().pipe(plannedCount).optional(),
  weightTons: WeightTonsSchema.optional(),
});
export type OrderChargePreviewQuery = z.infer<typeof OrderChargePreviewQuerySchema>;

/** Customers and agents to choose from on an order (and to filter the list by). */
export const OrderPartyOptionsQuerySchema = z.strictObject({
  search: SearchSchema,
  /** `active` (default) for the order form; `all` for list filters over old orders. */
  status: RecordStatusFilterSchema,
});
export type OrderPartyOptionsQuery = z.infer<typeof OrderPartyOptionsQuerySchema>;

/** The most options returned; a search narrows the choice. */
export const MAX_PARTY_OPTIONS = 50;

export const OrderCustomerOptionSchema = OrderCustomerRefSchema.extend({
  archived: z.boolean(),
});
export type OrderCustomerOption = z.infer<typeof OrderCustomerOptionSchema>;

export const OrderAgentOptionSchema = OrderAgentRefSchema.extend({ archived: z.boolean() });
export type OrderAgentOption = z.infer<typeof OrderAgentOptionSchema>;
