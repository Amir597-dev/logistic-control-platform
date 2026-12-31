import {
  type BulkQuantityUnit,
  type ContainerSize,
  CreateOrderRequestSchema,
  ORDER_CATEGORY_FIELD_OWNER,
  ORDER_CATEGORY_FIELDS,
  type OrderCategory,
  type OrderCategoryField,
  type OrderDetail,
  type ShipmentType,
  UpdateOrderRequestSchema,
} from '@lcs/contracts';
import type { FieldErrors, Resolver } from 'react-hook-form';

import { toInputDecimal } from '../../../lib/format';

/**
 * The order form's state and its translation to and from the API contract.
 * The form validates with the same Zod schemas the API uses, so the user
 * sees the server's rules before saving; the API checks them again.
 */

/** One row of "Container details". `containerId` is empty for a container not saved yet. */
export interface ContainerRowValues {
  containerId: string;
  containerNumber: string;
  sealNumber: string;
  size: ContainerSize;
  weightKg: string;
}

export interface OrderFormValues {
  orderNumber: string;
  orderDate: string;
  customerId: string;
  agentId: string;
  goodsDescription: string;
  remarks: string;
  /** Empty until one is chosen, also for a saved order without a category. */
  category: OrderCategory | '';
  atdRtaOperation: string;
  eslOperation: string;
  /** Empty while not answered: never sent as No. */
  partialShipment: '' | 'YES' | 'NO';
  shipmentType: ShipmentType;
  bulkQuantity: string;
  bulkQuantityUnit: BulkQuantityUnit;
  bulkWeightTons: string;
  planned20ft: number;
  planned40ft: number;
  containers: ContainerRowValues[];
}

export const ORDER_FORM_FIELDS = [
  'orderNumber',
  'orderDate',
  'customerId',
  'agentId',
  'goodsDescription',
  'remarks',
  'category',
  ...ORDER_CATEGORY_FIELDS,
  'shipmentType',
  'bulkQuantity',
  'bulkQuantityUnit',
  'bulkWeightTons',
  'planned20ft',
  'planned40ft',
] as const;

export function emptyContainerRow(size: ContainerSize): ContainerRowValues {
  return { containerId: '', containerNumber: '', sealNumber: '', size, weightKg: '' };
}

export function emptyOrderValues(today: string): OrderFormValues {
  return {
    orderNumber: '',
    orderDate: today,
    customerId: '',
    agentId: '',
    goodsDescription: '',
    remarks: '',
    category: '',
    atdRtaOperation: '',
    eslOperation: '',
    partialShipment: '',
    shipmentType: 'CONTAINER',
    bulkQuantity: '',
    bulkQuantityUnit: 'MT',
    bulkWeightTons: '',
    planned20ft: 0,
    planned40ft: 0,
    containers: [],
  };
}

/** The saved order as form values, with empty rows for planned containers not recorded yet. */
export function orderToValues(order: OrderDetail): OrderFormValues {
  const planned20ft = order.containerPlan?.planned20ft ?? 0;
  const planned40ft = order.containerPlan?.planned40ft ?? 0;
  return {
    orderNumber: order.orderNumber,
    orderDate: order.orderDate,
    customerId: order.customer.id,
    agentId: order.agent.id,
    goodsDescription: order.goodsDescription,
    remarks: order.remarks ?? '',
    category: order.category ?? '',
    atdRtaOperation: order.atdRtaOperation ?? '',
    eslOperation: order.eslOperation ?? '',
    partialShipment: order.partialShipment === null ? '' : order.partialShipment ? 'YES' : 'NO',
    shipmentType: order.shipmentType,
    bulkQuantity: toInputDecimal(order.bulk?.quantity),
    bulkQuantityUnit: order.bulk?.quantityUnit ?? 'MT',
    bulkWeightTons: toInputDecimal(order.bulk?.weightTons),
    planned20ft,
    planned40ft,
    containers: syncContainerRows(
      order.containers.map((container) => ({
        containerId: container.id,
        containerNumber: container.containerNumber,
        sealNumber: container.sealNumber,
        size: container.size,
        weightKg: toInputDecimal(container.weightKg),
      })),
      planned20ft,
      planned40ft,
    ),
  };
}

/** A row left completely empty is not sent: its container is recorded later. */
export function isBlankContainerRow(row: ContainerRowValues): boolean {
  return (
    row.containerId === '' &&
    row.containerNumber.trim() === '' &&
    row.sealNumber.trim() === '' &&
    row.weightKg.trim() === ''
  );
}

/**
 * Keeps one row per planned container: 20-foot rows first, then 40-foot. A
 * size short of rows gets empty ones; surplus empty rows are dropped. Filled
 * rows are never dropped, so a plan cut below them shows a validation error
 * instead of losing what was typed.
 */
export function syncContainerRows(
  rows: readonly ContainerRowValues[],
  planned20ft: number,
  planned40ft: number,
): ContainerRowValues[] {
  const forSize = (size: ContainerSize, planned: number) => {
    const sized = rows.filter((row) => row.size === size);
    let surplus = sized.length - planned;
    const kept = [...sized]
      .reverse()
      .filter((row) => {
        if (surplus > 0 && isBlankContainerRow(row)) {
          surplus -= 1;
          return false;
        }
        return true;
      })
      .reverse();
    while (kept.length < planned) kept.push(emptyContainerRow(size));
    return kept;
  };
  return [...forSize('FT20', planned20ft), ...forSize('FT40', planned40ft)];
}

/** Rows that will be saved (not blank), counted for "Container details (2 of 3)". */
export function filledContainerCount(values: Pick<OrderFormValues, 'containers'>): number {
  return values.containers.filter((row) => !isBlankContainerRow(row)).length;
}

/**
 * Fields of another category that still hold a value. The form keeps them, so
 * changing the category back loses nothing, but they are not sent: saving
 * clears them, after the user confirms.
 */
export function droppedCategoryFields(values: OrderFormValues): OrderCategoryField[] {
  return ORDER_CATEGORY_FIELDS.filter(
    (field) => values[field].trim() !== '' && values.category !== ORDER_CATEGORY_FIELD_OWNER[field],
  );
}

/** The chosen category with its own fields only. */
function categoryRequest(values: OrderFormValues): Record<string, unknown> {
  const category = values.category === '' ? null : values.category;
  switch (category) {
    case 'MULTIMODAL':
      return {
        category,
        atdRtaOperation: values.atdRtaOperation,
        eslOperation: values.eslOperation,
      };
    case 'EXPORT':
      return {
        category,
        partialShipment: values.partialShipment === '' ? null : values.partialShipment === 'YES',
      };
    default:
      return { category };
  }
}

export interface OrderRequestDraft {
  readonly body: Record<string, unknown>;
  /** Form row index of each container sent, by its position in the request. */
  readonly rowIndexes: readonly number[];
}

/** Builds the API request from the form (blank container rows are left out). */
export function buildOrderRequest(
  values: OrderFormValues,
  version: number | null,
): OrderRequestDraft {
  const common = {
    ...(version === null ? {} : { version }),
    orderNumber: values.orderNumber,
    orderDate: values.orderDate,
    customerId: values.customerId,
    agentId: values.agentId,
    goodsDescription: values.goodsDescription,
    remarks: values.remarks,
    ...categoryRequest(values),
  };
  if (values.shipmentType === 'BULK') {
    return {
      body: {
        ...common,
        shipmentType: 'BULK',
        bulk: {
          quantity: values.bulkQuantity,
          quantityUnit: values.bulkQuantityUnit,
          weightTons: values.bulkWeightTons,
        },
      },
      rowIndexes: [],
    };
  }
  const rowIndexes: number[] = [];
  const containers = values.containers.flatMap((row, index) => {
    if (isBlankContainerRow(row)) return [];
    rowIndexes.push(index);
    return [
      {
        ...(row.containerId ? { id: row.containerId } : {}),
        containerNumber: row.containerNumber,
        sealNumber: row.sealNumber,
        size: row.size,
        weightKg: row.weightKg,
      },
    ];
  });
  return {
    body: {
      ...common,
      shipmentType: 'CONTAINER',
      containerPlan: { planned20ft: values.planned20ft, planned40ft: values.planned40ft },
      containers,
    },
    rowIndexes,
  };
}

const API_TO_FORM: Readonly<Record<string, string>> = {
  'bulk.quantity': 'bulkQuantity',
  'bulk.quantityUnit': 'bulkQuantityUnit',
  'bulk.weightTons': 'bulkWeightTons',
  'containerPlan.planned20ft': 'planned20ft',
  'containerPlan.planned40ft': 'planned40ft',
};

/**
 * The form field an API or contract error path belongs to, e.g.
 * `containers.0.containerNumber` → `containers.2.containerNumber` when the
 * first container sent is the form's third row. Undefined when the form has
 * no such field (the error is then shown as a message for the whole form).
 */
export function formFieldForPath(path: string, rowIndexes: readonly number[]): string | undefined {
  const mapped = API_TO_FORM[path];
  if (mapped) return mapped;
  if ((ORDER_FORM_FIELDS as readonly string[]).includes(path)) return path;
  const match = /^containers\.(\d+)\.(\w+)$/.exec(path);
  if (!match) return undefined;
  const row = rowIndexes[Number(match[1])];
  if (row === undefined) return undefined;
  // An unknown container id is reported against the row's number.
  const field = match[2] === 'id' ? 'containerNumber' : match[2];
  return ['containerNumber', 'sealNumber', 'size', 'weightKg'].includes(field ?? '')
    ? `containers.${String(row)}.${field ?? ''}`
    : undefined;
}

/** Validates the form with the API contract; returns messages by form field. */
export function validateOrderForm(
  values: OrderFormValues,
  version: number | null,
): { readonly valid: boolean; readonly fields: Readonly<Record<string, string>> } {
  const { body, rowIndexes } = buildOrderRequest(values, version);
  const schema = version === null ? CreateOrderRequestSchema : UpdateOrderRequestSchema;
  const result = schema.safeParse(body);
  if (result.success) return { valid: true, fields: {} };
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const field = formFieldForPath(issue.path.map(String).join('.'), rowIndexes);
    if (field && !(field in fields)) fields[field] = issue.message;
  }
  // A problem the form cannot point at still blocks saving.
  if (Object.keys(fields).length === 0) fields.root = 'Check the order details';
  return { valid: false, fields };
}

/** Nested react-hook-form errors from dotted field paths. */
function toFieldErrors(fields: Readonly<Record<string, string>>): FieldErrors<OrderFormValues> {
  const errors: Record<string, unknown> = {};
  for (const [path, message] of Object.entries(fields)) {
    const parts = path.split('.');
    let node = errors;
    parts.forEach((part, index) => {
      if (index === parts.length - 1) {
        node[part] = { type: 'validation', message };
      } else {
        node[part] ??= /^\d+$/.test(parts[index + 1] ?? '') ? [] : {};
        node = node[part] as Record<string, unknown>;
      }
    });
  }
  return errors;
}

/** react-hook-form resolver running {@link validateOrderForm}. */
export function orderFormResolver(version: () => number | null): Resolver<OrderFormValues> {
  return (values) => {
    const result = validateOrderForm(values, version());
    return result.valid
      ? { values, errors: {} }
      : { values: {}, errors: toFieldErrors(result.fields) };
  };
}
