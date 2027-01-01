import { z } from 'zod';

import { PaginationQuerySchema } from './common.js';
import {
  collapseWhitespace,
  commaSeparatedFilter,
  DateOnlySchema,
  optionalText,
  requiredText,
  SearchSchema,
  VersionSchema,
} from './fields.js';
import {
  BulkQuantitySchema,
  ContainerSizeSchema,
  OrderCustomerRefSchema,
  type OrderStatus,
  OrderStatusSchema,
  OrderSummarySchema,
  positiveDecimal,
  ShipmentProgressSchema,
  ShipmentTypeSchema,
  WeightKgSchema,
} from './orders.js';

/**
 * Waybill contracts (Phase 6; spec section 3.4 WB 01-07, section 5.2, client
 * "Management > Waybill"). A waybill ships part or all of an order: one or
 * more of a container order's containers, or a quantity of a bulk order in
 * the order's unit. It carries the driver, vehicle, date, checkpoint, final
 * destination, inspection location (Galafi or Dewele), weight, tariffs and
 * goods, and has a stable number such as `WB-000001`.
 *
 * Rules confirmed for Phase 6 are recorded in ADR 0008: no drafts (creating
 * a waybill commits it), orders from Processing on take waybills, tariffs in
 * USD, corrections change the details only (a new revision), reversal is the
 * only way back, and the order status always follows the committed waybills.
 */

// ---------------------------------------------------------------------------
// Status, inspection location and number
// ---------------------------------------------------------------------------

/** No Draft status (ADR 0008): a waybill is committed when it is created. */
export const WAYBILL_STATUSES = ['COMMITTED', 'REVERSED'] as const;
export type WaybillStatus = (typeof WAYBILL_STATUSES)[number];
export const WaybillStatusSchema = z.enum(WAYBILL_STATUSES);

export const WAYBILL_STATUS_LABELS: Readonly<Record<WaybillStatus, string>> = {
  COMMITTED: 'Committed',
  REVERSED: 'Reversed',
};

export const INSPECTION_LOCATIONS = ['GALAFI', 'DEWELE'] as const;
export type InspectionLocation = (typeof INSPECTION_LOCATIONS)[number];
export const InspectionLocationSchema = z.enum(INSPECTION_LOCATIONS, {
  error: 'Choose Galafi or Dewele',
});

export const INSPECTION_LOCATION_LABELS: Readonly<Record<InspectionLocation, string>> = {
  GALAFI: 'Galafi',
  DEWELE: 'Dewele',
};

/** `WB-` and a six-digit sequence, allocated by the API when the waybill is committed. */
export const WAYBILL_NUMBER_PATTERN = /^WB-\d{6}$/;
export const MAX_WAYBILL_SEQUENCE = 999_999;

export function formatWaybillNumber(sequence: number): string {
  return `WB-${String(sequence).padStart(6, '0')}`;
}

/** A printed or downloaded copy of a waybill revision (spec WB 05, WB 07). */
export const WAYBILL_OUTPUT_PURPOSES = ['PRINT', 'DOWNLOAD'] as const;
export type WaybillOutputPurpose = (typeof WAYBILL_OUTPUT_PURPOSES)[number];
export const WaybillOutputPurposeSchema = z.enum(WAYBILL_OUTPUT_PURPOSES);

export const WAYBILL_OUTPUT_PURPOSE_LABELS: Readonly<Record<WaybillOutputPurpose, string>> = {
  PRINT: 'Printed',
  DOWNLOAD: 'Downloaded',
};

// ---------------------------------------------------------------------------
// Shipment arithmetic (spec section 5.2)
// ---------------------------------------------------------------------------

/**
 * Quantities travel as decimal strings with at most 4 decimals (NUMERIC(19,4)).
 * The shipment rules compare them exactly as integers of ten-thousandths, so
 * the web preview and the API can never disagree through floating point.
 */
const QUANTITY_SCALE = 4;
const QUANTITY_PATTERN = /^(\d+)(?:\.(\d{1,4}))?$/;

export function quantityUnits(value: string): bigint {
  const match = QUANTITY_PATTERN.exec(value.trim().replace(/,/g, ''));
  if (!match) throw new Error(`Not a quantity: ${value}`);
  const fraction = (match[2] ?? '').padEnd(QUANTITY_SCALE, '0');
  return BigInt(match[1] ?? '0') * 10n ** BigInt(QUANTITY_SCALE) + BigInt(fraction);
}

/** Ten-thousandths back to a decimal string at database precision ("250.0000"). */
export function formatQuantityUnits(units: bigint): string {
  const negative = units < 0n;
  const absolute = negative ? -units : units;
  const scale = 10n ** BigInt(QUANTITY_SCALE);
  const whole = absolute / scale;
  const fraction = String(absolute % scale).padStart(QUANTITY_SCALE, '0');
  return `${negative ? '-' : ''}${String(whole)}.${fraction}`;
}

/** Statuses whose orders take new waybills (ADR 0008: from Processing on, not Completed). */
export const WAYBILL_ORDER_STATUSES = [
  'PROCESSING',
  'GOODS_IN_FREEZONE',
  'PARTIALLY_SHIPPED',
] as const satisfies readonly OrderStatus[];

export function acceptsWaybills(status: OrderStatus): boolean {
  return (WAYBILL_ORDER_STATUSES as readonly OrderStatus[]).includes(status);
}

/** An order's status before anything shipped: Goods in Freezone once a No9 Approved operation is posted. */
export type PreShipmentStatus = 'PROCESSING' | 'GOODS_IN_FREEZONE';

/**
 * The order status the committed waybills call for (spec 5.1, 5.2; ADR 0008):
 * nothing shipped leaves the order in its pre-shipment status, part of the
 * requirement makes it Partially Shipped, all of it Completed. `required`
 * and `shipped` are decimal strings in the same unit (containers or the bulk
 * quantity unit).
 */
export function shipmentStatus(
  required: string,
  shipped: string,
  preShipment: PreShipmentStatus,
): OrderStatus {
  const shippedUnits = quantityUnits(shipped);
  if (shippedUnits === 0n) return preShipment;
  return shippedUnits >= quantityUnits(required) ? 'COMPLETED' : 'PARTIALLY_SHIPPED';
}

// ---------------------------------------------------------------------------
// Field rules
// ---------------------------------------------------------------------------

/** Vehicle plate as entered, in capitals with single spaces: 2-20 letters, digits, dashes or spaces. */
export const VEHICLE_PLATE_PATTERN = /^[A-Z0-9][A-Z0-9 -]{0,18}[A-Z0-9]$/;

export const VehiclePlateSchema = z
  .string({ error: 'Required' })
  .transform((value) => collapseWhitespace(value).toUpperCase())
  .pipe(
    z
      .string()
      .min(1, 'Required')
      .regex(VEHICLE_PLATE_PATTERN, 'Use 2 to 20 letters, digits, dashes or spaces'),
  );

/** Tariffs in US dollars (ADR 0008), at most 2 decimal places. */
export const TariffUsdSchema = positiveDecimal(2, '420.00');

/** At most this many containers on one waybill (a search narrows long lists). */
export const MAX_WAYBILL_CONTAINERS = 100;

const RETURN_TARIFF_REQUIRED = 'Enter the tariff for the return container';
const RETURN_TARIFF_BULK = 'Not applicable for bulk';

/** The details a waybill carries, shared by creation and correction. */
const waybillDetails = {
  driverName: requiredText(100),
  vehiclePlate: VehiclePlateSchema,
  waybillDate: DateOnlySchema,
  checkpoint: requiredText(100),
  finalDestination: requiredText(100),
  inspectionLocation: InspectionLocationSchema,
  /** Total weight of the waybill in kilograms. */
  weightKg: WeightKgSchema,
  tariffDestinationUsd: TariffUsdSchema,
  /** Container waybills only; null or absent for bulk (ADR 0008). */
  tariffReturnUsd: TariffUsdSchema.nullable().optional(),
  goodsDescription: requiredText(300),
};

function checkReturnTariff(
  shipmentType: 'BULK' | 'CONTAINER',
  tariffReturnUsd: string | null | undefined,
  ctx: z.RefinementCtx,
): void {
  const present = tariffReturnUsd !== null && tariffReturnUsd !== undefined;
  if (shipmentType === 'CONTAINER' && !present) {
    ctx.addIssue({ code: 'custom', path: ['tariffReturnUsd'], message: RETURN_TARIFF_REQUIRED });
  }
  if (shipmentType === 'BULK' && present) {
    ctx.addIssue({ code: 'custom', path: ['tariffReturnUsd'], message: RETURN_TARIFF_BULK });
  }
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

/**
 * New waybill, committed in one step (ADR 0008: no drafts). The shipment type
 * must be the order's: a container waybill lists the containers it carries, a
 * bulk waybill the quantity in the order's unit. The number, status effect
 * and creator come from the API.
 */
export const CreateWaybillRequestSchema = z
  .discriminatedUnion(
    'shipmentType',
    [
      z.strictObject({
        orderId: z.uuid('Select an order'),
        shipmentType: z.literal('CONTAINER'),
        containerIds: z
          .array(z.uuid('Invalid identifier'), { error: 'Select at least one container' })
          .min(1, 'Select at least one container')
          .max(MAX_WAYBILL_CONTAINERS, `At most ${String(MAX_WAYBILL_CONTAINERS)} containers`),
        ...waybillDetails,
      }),
      z.strictObject({
        orderId: z.uuid('Select an order'),
        shipmentType: z.literal('BULK'),
        quantity: BulkQuantitySchema,
        ...waybillDetails,
      }),
    ],
    { error: 'Choose Bulk or Container' },
  )
  .superRefine((value, ctx) => {
    checkReturnTariff(value.shipmentType, value.tariffReturnUsd, ctx);
    if (value.shipmentType === 'CONTAINER') {
      const seen = new Set<string>();
      value.containerIds.forEach((id, index) => {
        if (seen.has(id)) {
          ctx.addIssue({
            code: 'custom',
            path: ['containerIds', index],
            message: 'This container is selected twice',
          });
        }
        seen.add(id);
      });
    }
  });
export type CreateWaybillRequest = z.input<typeof CreateWaybillRequestSchema>;
export type CreateWaybillCommand = z.output<typeof CreateWaybillRequestSchema>;

/**
 * Correction of a committed waybill (spec WB 07; ADR 0008): every detail may
 * change, never the allocation; the result is the next revision with the
 * reason. The return-container tariff rule depends on the waybill's shipment
 * type and is checked by the API.
 */
export const CorrectWaybillRequestSchema = z.strictObject({
  version: VersionSchema,
  reason: requiredText(500),
  ...waybillDetails,
});
export type CorrectWaybillRequest = z.input<typeof CorrectWaybillRequestSchema>;
export type CorrectWaybillCommand = z.output<typeof CorrectWaybillRequestSchema>;

/**
 * Reversal of a committed waybill (spec 5.2): needs a reason and the waybill
 * number typed again; the allocation is released and the order status
 * recalculated. Cannot be undone.
 */
export const ReverseWaybillRequestSchema = z.strictObject({
  version: VersionSchema,
  reason: requiredText(500),
  /** The waybill number typed by the user, e.g. `WB-000184`. */
  confirmation: z
    .string({ error: 'Type the waybill number to confirm' })
    .transform((value) => collapseWhitespace(value).toUpperCase())
    .pipe(z.string().min(1, 'Type the waybill number to confirm')),
});
export type ReverseWaybillRequest = z.input<typeof ReverseWaybillRequestSchema>;
export type ReverseWaybillCommand = z.output<typeof ReverseWaybillRequestSchema>;

/**
 * A copy of a waybill revision as a PDF (spec WB 05). The first copy of a
 * revision is its issue; every later copy is a reprint and needs a reason
 * (spec WB 07). The response is the PDF itself.
 */
export const WaybillOutputRequestSchema = z.strictObject({
  revision: z.number({ error: 'Choose a revision' }).int().min(1),
  purpose: WaybillOutputPurposeSchema,
  reason: optionalText(500),
});
export type WaybillOutputRequest = z.input<typeof WaybillOutputRequestSchema>;
export type WaybillOutputCommand = z.output<typeof WaybillOutputRequestSchema>;

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

const userRef = z.object({ id: z.uuid(), displayName: z.string() });

/** Unit of an allocation: containers, or the bulk order's quantity unit. */
export const AllocationUnitSchema = ShipmentProgressSchema.shape.unit;
export type AllocationUnit = z.infer<typeof AllocationUnitSchema>;

/** The order a waybill ships, as the order bar of the waybill screens shows it. */
export const WaybillOrderSchema = OrderSummarySchema.pick({
  id: true,
  orderNumber: true,
  orderDate: true,
  status: true,
  shipmentType: true,
  goodsDescription: true,
  bulk: true,
  containerPlan: true,
  progress: true,
  version: true,
}).extend({
  /** With the telephone the waybill prints; null when the customer record has none. */
  customer: OrderCustomerRefSchema.extend({ telephone: z.string().nullable() }),
  /** True while the order takes new waybills: Processing, Goods in Freezone, Partially Shipped. */
  acceptsWaybills: z.boolean(),
  /** The status the order returns to when nothing is shipped (ADR 0008). */
  preShipmentStatus: z.enum(['PROCESSING', 'GOODS_IN_FREEZONE']),
});
export type WaybillOrder = z.infer<typeof WaybillOrderSchema>;

/** An order in the picker, with the container number that matched the search, if one did. */
export const WaybillOrderMatchSchema = WaybillOrderSchema.extend({
  matchedContainer: z.string().nullable(),
});
export type WaybillOrderMatch = z.infer<typeof WaybillOrderMatchSchema>;

/** A container of the order, with the committed waybill carrying it (null: available). */
export const WaybillContainerOptionSchema = z.object({
  id: z.uuid(),
  containerNumber: z.string(),
  sealNumber: z.string(),
  size: ContainerSizeSchema,
  weightKg: z.string(),
  waybill: z.object({ id: z.uuid(), waybillNumber: z.string() }).nullable(),
});
export type WaybillContainerOption = z.infer<typeof WaybillContainerOptionSchema>;

/** What the allocation step needs: the order and, for container orders, its containers. */
export const WaybillAllocationSchema = z.object({
  order: WaybillOrderSchema,
  /** Recorded containers of a container order (empty for bulk), available ones first. */
  containers: z.array(WaybillContainerOptionSchema),
  /** Planned containers without a recorded number: they must be added on the order first. */
  unrecordedContainers: z.number().int(),
});
export type WaybillAllocation = z.infer<typeof WaybillAllocationSchema>;

/** One allocation line: a container (with its details as shipped) or the bulk quantity. */
export const WaybillLineSchema = z.object({
  containerId: z.uuid().nullable(),
  containerNumber: z.string().nullable(),
  sealNumber: z.string().nullable(),
  size: ContainerSizeSchema.nullable(),
  weightKg: z.string().nullable(),
  /** 1 for a container; the bulk quantity in the order's unit. */
  quantity: z.string(),
});
export type WaybillLine = z.infer<typeof WaybillLineSchema>;

/** The details of one revision; revision 1 as committed, then each correction. */
export const WaybillDetailsSchema = z.object({
  driverName: z.string(),
  vehiclePlate: z.string(),
  waybillDate: DateOnlySchema,
  checkpoint: z.string(),
  finalDestination: z.string(),
  inspectionLocation: InspectionLocationSchema,
  weightKg: z.string(),
  tariffDestinationUsd: z.string(),
  tariffReturnUsd: z.string().nullable(),
  goodsDescription: z.string(),
});
export type WaybillDetails = z.infer<typeof WaybillDetailsSchema>;

export const WaybillRevisionSchema = WaybillDetailsSchema.extend({
  revision: z.number().int(),
  /** Null for revision 1; the correction reason otherwise. */
  reason: z.string().nullable(),
  createdAt: z.iso.datetime(),
  createdBy: userRef,
});
export type WaybillRevision = z.infer<typeof WaybillRevisionSchema>;

/** One recorded PDF copy; `sequence` counts the copies of its revision (2 and above are reprints). */
export const WaybillOutputSchema = z.object({
  id: z.uuid(),
  revision: z.number().int(),
  purpose: WaybillOutputPurposeSchema,
  sequence: z.number().int(),
  reason: z.string().nullable(),
  createdAt: z.iso.datetime(),
  createdBy: userRef,
});
export type WaybillOutput = z.infer<typeof WaybillOutputSchema>;

export const WaybillStatusEffectSchema = z.object({
  from: OrderStatusSchema,
  to: OrderStatusSchema,
});
export type WaybillStatusEffect = z.infer<typeof WaybillStatusEffectSchema>;

export const WaybillReversalSchema = z.object({
  reversedAt: z.iso.datetime(),
  reversedBy: userRef,
  reason: z.string(),
  /** The order status before and after the reversal (the same when it did not change). */
  statusEffect: WaybillStatusEffectSchema,
});
export type WaybillReversal = z.infer<typeof WaybillReversalSchema>;

export const WaybillSummarySchema = WaybillDetailsSchema.extend({
  id: z.uuid(),
  waybillNumber: z.string(),
  status: WaybillStatusSchema,
  order: z.object({ id: z.uuid(), orderNumber: z.string(), status: OrderStatusSchema }),
  customer: z.object({ id: z.uuid(), code: z.string(), companyName: z.string() }),
  shipmentType: ShipmentTypeSchema,
  /** What the waybill ships: the number of containers, or the bulk quantity in its unit. */
  allocation: z.object({ quantity: z.string(), unit: AllocationUnitSchema }),
  /** The current revision: 1 as committed; each correction adds one. */
  revision: z.number().int(),
  /** Copies recorded of the current revision. */
  revisionOutputs: z.number().int(),
  createdAt: z.iso.datetime(),
  createdBy: userRef,
  /** Concurrency token for corrections and reversal. */
  version: z.number().int(),
  updatedAt: z.iso.datetime(),
});
export type WaybillSummary = z.infer<typeof WaybillSummarySchema>;

export const WaybillDetailSchema = WaybillSummarySchema.extend({
  order: WaybillOrderSchema,
  lines: z.array(WaybillLineSchema),
  /**
   * The order status before and after the waybill was committed; the same
   * status twice when a further partial waybill left it Partially Shipped.
   */
  statusEffect: WaybillStatusEffectSchema,
  reversal: WaybillReversalSchema.nullable(),
  /** Oldest first. */
  revisions: z.array(WaybillRevisionSchema),
  /** Oldest first. */
  outputs: z.array(WaybillOutputSchema),
});
export type WaybillDetail = z.infer<typeof WaybillDetailSchema>;

/** What reversing the waybill now would do, as the API will apply it. */
export const WaybillReversalPreviewSchema = z.object({
  orderStatusBefore: OrderStatusSchema,
  orderStatusAfter: OrderStatusSchema,
  unit: AllocationUnitSchema,
  shippedBefore: z.string(),
  shippedAfter: z.string(),
  remainingBefore: z.string(),
  remainingAfter: z.string(),
  /** Containers that become available again. */
  releasedContainers: z.array(z.string()),
  /**
   * Containers that cannot reopen because another open order now has them
   * (the order was Completed meanwhile): the reversal would be refused.
   */
  blockingContainers: z.array(z.object({ containerNumber: z.string(), orderNumber: z.string() })),
});
export type WaybillReversalPreview = z.infer<typeof WaybillReversalPreviewSchema>;

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export const WAYBILL_SORT_FIELDS = ['waybillDate', 'waybillNumber', 'createdAt'] as const;
export type WaybillSortField = (typeof WAYBILL_SORT_FIELDS)[number];

/**
 * Waybill list. Dates are inclusive `from` and exclusive `to` (spec 7.4). The
 * search matches the waybill number, order number, customer, driver, vehicle
 * and container numbers.
 */
export const WaybillListQuerySchema = PaginationQuerySchema.extend({
  orderId: z.uuid().optional(),
  search: SearchSchema,
  status: commaSeparatedFilter(WaybillStatusSchema, WAYBILL_STATUSES.length),
  shipmentType: ShipmentTypeSchema.optional(),
  from: DateOnlySchema.optional(),
  to: DateOnlySchema.optional(),
  sort: z.enum(WAYBILL_SORT_FIELDS).default('waybillDate'),
  order: z.enum(['asc', 'desc']).default('desc'),
})
  .strict()
  .refine((query) => !query.from || !query.to || query.from < query.to, {
    error: 'The end date must be after the start date',
    path: ['to'],
  });
export type WaybillListQuery = z.infer<typeof WaybillListQuerySchema>;

/** Orders to pick on the new-waybill screen. */
export const WaybillOrderOptionsQuerySchema = z.strictObject({
  search: SearchSchema,
  /** `open` (default): orders that take new waybills; `all` every order. */
  scope: z.enum(['open', 'all']).default('open'),
});
export type WaybillOrderOptionsQuery = z.infer<typeof WaybillOrderOptionsQuerySchema>;

/** The most options returned by the option endpoints; a search narrows the choice. */
export const MAX_WAYBILL_OPTIONS = 50;

/** Fields with suggestions from earlier waybills (ADR 0008: free text, no master list). */
export const WAYBILL_PLACE_FIELDS = ['checkpoint', 'finalDestination'] as const;
export type WaybillPlaceField = (typeof WAYBILL_PLACE_FIELDS)[number];

export const WaybillPlaceSuggestionsQuerySchema = z.strictObject({
  field: z.enum(WAYBILL_PLACE_FIELDS),
  search: SearchSchema,
});
export type WaybillPlaceSuggestionsQuery = z.infer<typeof WaybillPlaceSuggestionsQuerySchema>;

export const MAX_PLACE_SUGGESTIONS = 20;
