import {
  acceptsWaybills,
  type PreShipmentStatus,
  type WaybillDetail,
  type WaybillDetails,
  type WaybillOrder,
  type WaybillSummary,
} from '@lcs/contracts';

import { dateOnlyFromDb } from '../../lib/dates.js';
import { moneyToString } from '../../lib/persistence.js';
import { type DbClient, Prisma } from '../../lib/prisma.js';
import { shipmentProgress } from '../orders/index.js';

const USER_REF = { select: { id: true, displayName: true } } as const;

/** Columns of an order shown in the waybill screens' order bar. */
export const ORDER_SELECT = {
  id: true,
  orderNumber: true,
  orderDate: true,
  status: true,
  shipmentType: true,
  goodsDescription: true,
  bulkQuantity: true,
  bulkQuantityUnit: true,
  bulkWeightTons: true,
  planned20ft: true,
  planned40ft: true,
  version: true,
  customer: {
    select: { id: true, code: true, customerName: true, companyName: true, telephone: true },
  },
} as const satisfies Prisma.OrderSelect;

export type OrderBarRow = Prisma.OrderGetPayload<{ select: typeof ORDER_SELECT }>;

export const SUMMARY_INCLUDE = {
  order: {
    select: {
      id: true,
      orderNumber: true,
      status: true,
      customer: { select: { id: true, code: true, companyName: true } },
    },
  },
  createdBy: USER_REF,
} as const satisfies Prisma.WaybillInclude;

export const DETAIL_INCLUDE = {
  order: { select: ORDER_SELECT },
  createdBy: USER_REF,
  reversedBy: USER_REF,
  lines: { orderBy: [{ containerNumber: 'asc' }, { id: 'asc' }] },
  revisions: { orderBy: { revision: 'asc' }, include: { createdBy: USER_REF } },
  outputs: {
    orderBy: [{ createdAt: 'asc' }, { revision: 'asc' }, { sequence: 'asc' }],
    include: { createdBy: USER_REF },
  },
} as const satisfies Prisma.WaybillInclude;

export type SummaryRow = Prisma.WaybillGetPayload<{ include: typeof SUMMARY_INCLUDE }>;
export type DetailRow = Prisma.WaybillGetPayload<{ include: typeof DETAIL_INCLUDE }>;

/** Shipment facts of an order the bar needs besides its columns. */
export interface OrderShipmentFacts {
  readonly shipped: Prisma.Decimal;
  readonly preShipmentStatus: PreShipmentStatus;
}

/** Quantities at database precision ("400.0000"); container counts as whole numbers ("2"). */
export function quantityToString(value: Prisma.Decimal, unit: string): string {
  return unit === 'CONTAINER' ? value.toFixed(0) : value.toFixed(4);
}

export function toWaybillOrder(row: OrderBarRow, facts: OrderShipmentFacts): WaybillOrder {
  return {
    id: row.id,
    orderNumber: row.orderNumber,
    orderDate: dateOnlyFromDb(row.orderDate),
    status: row.status,
    shipmentType: row.shipmentType,
    customer: { ...row.customer },
    goodsDescription: row.goodsDescription,
    bulk:
      row.shipmentType === 'BULK' &&
      row.bulkQuantity !== null &&
      row.bulkQuantityUnit !== null &&
      row.bulkWeightTons !== null
        ? {
            quantity: row.bulkQuantity.toFixed(4),
            quantityUnit: row.bulkQuantityUnit,
            weightTons: row.bulkWeightTons.toFixed(3),
          }
        : null,
    containerPlan:
      row.shipmentType === 'CONTAINER'
        ? { planned20ft: row.planned20ft ?? 0, planned40ft: row.planned40ft ?? 0 }
        : null,
    progress: shipmentProgress(row, facts.shipped),
    version: row.version,
    acceptsWaybills: acceptsWaybills(row.status),
    preShipmentStatus: facts.preShipmentStatus,
  };
}

/**
 * Shipped totals and pre-shipment statuses of orders, for the order bar. An
 * order returns to Goods in Freezone when nothing is shipped once a No9
 * Approved operation is posted, otherwise to Processing (ADR 0008).
 */
export async function orderShipmentFacts(
  tx: DbClient,
  orderIds: readonly string[],
): Promise<Map<string, OrderShipmentFacts>> {
  if (orderIds.length === 0) return new Map();
  const [shipped, approved] = await Promise.all([
    tx.waybillLine.groupBy({
      by: ['orderId'],
      where: { orderId: { in: [...orderIds] }, releasedAt: null },
      _sum: { quantity: true },
    }),
    tx.operation.findMany({
      where: { orderId: { in: [...orderIds] }, expenseType: { is: { systemKey: 'NO9_APPROVED' } } },
      distinct: ['orderId'],
      select: { orderId: true },
    }),
  ]);
  const shippedByOrder = new Map(shipped.map((row) => [row.orderId, row._sum.quantity]));
  const freezone = new Set(approved.map((row) => row.orderId));
  return new Map(
    orderIds.map((id) => [
      id,
      {
        shipped: shippedByOrder.get(id) ?? new Prisma.Decimal(0),
        preShipmentStatus: freezone.has(id) ? 'GOODS_IN_FREEZONE' : 'PROCESSING',
      },
    ]),
  );
}

interface DetailColumns {
  readonly driverName: string;
  readonly vehiclePlate: string;
  readonly waybillDate: Date;
  readonly checkpoint: string;
  readonly finalDestination: string;
  readonly inspectionLocation: WaybillDetails['inspectionLocation'];
  readonly weightKg: Prisma.Decimal;
  readonly tariffDestinationUsd: Prisma.Decimal;
  readonly tariffReturnUsd: Prisma.Decimal | null;
  readonly goodsDescription: string;
}

export function toDetails(row: DetailColumns): WaybillDetails {
  return {
    driverName: row.driverName,
    vehiclePlate: row.vehiclePlate,
    waybillDate: dateOnlyFromDb(row.waybillDate),
    checkpoint: row.checkpoint,
    finalDestination: row.finalDestination,
    inspectionLocation: row.inspectionLocation,
    weightKg: row.weightKg.toFixed(4),
    tariffDestinationUsd: moneyToString(row.tariffDestinationUsd),
    tariffReturnUsd: row.tariffReturnUsd === null ? null : moneyToString(row.tariffReturnUsd),
    goodsDescription: row.goodsDescription,
  };
}

type SummarySource = Omit<SummaryRow, 'order'> & {
  readonly order: {
    readonly id: string;
    readonly orderNumber: string;
    readonly status: SummaryRow['order']['status'];
    readonly customer: SummaryRow['order']['customer'];
  };
};

export function toSummary(row: SummarySource, revisionOutputs: number): WaybillSummary {
  const unit = row.quantityUnit ?? 'CONTAINER';
  return {
    ...toDetails(row),
    id: row.id,
    waybillNumber: row.waybillNumber,
    status: row.status,
    order: { id: row.order.id, orderNumber: row.order.orderNumber, status: row.order.status },
    customer: {
      id: row.order.customer.id,
      code: row.order.customer.code,
      companyName: row.order.customer.companyName,
    },
    shipmentType: row.shipmentType,
    allocation: { quantity: quantityToString(row.quantity, unit), unit },
    revision: row.revision,
    revisionOutputs,
    createdAt: row.createdAt.toISOString(),
    createdBy: { ...row.createdBy },
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toDetail(row: DetailRow, facts: OrderShipmentFacts): WaybillDetail {
  const currentOutputs = row.outputs.filter((output) => output.revision === row.revision).length;
  return {
    ...toSummary({ ...row, order: { ...row.order, customer: row.order.customer } }, currentOutputs),
    order: toWaybillOrder(row.order, facts),
    lines: row.lines.map((line) => ({
      containerId: line.containerId,
      containerNumber: line.containerNumber,
      sealNumber: line.sealNumber,
      size: line.size,
      weightKg: line.weightKg === null ? null : line.weightKg.toFixed(4),
      quantity: quantityToString(line.quantity, row.quantityUnit ?? 'CONTAINER'),
    })),
    statusEffect: { from: row.orderStatusBefore, to: row.orderStatusAfter },
    reversal:
      row.status === 'REVERSED' &&
      row.reversedAt !== null &&
      row.reversedBy !== null &&
      row.reversalReason !== null &&
      row.reversalOrderStatusBefore !== null &&
      row.reversalOrderStatusAfter !== null
        ? {
            reversedAt: row.reversedAt.toISOString(),
            reversedBy: { ...row.reversedBy },
            reason: row.reversalReason,
            statusEffect: { from: row.reversalOrderStatusBefore, to: row.reversalOrderStatusAfter },
          }
        : null,
    revisions: row.revisions.map((revision) => ({
      ...toDetails(revision),
      revision: revision.revision,
      reason: revision.reason,
      createdAt: revision.createdAt.toISOString(),
      createdBy: { ...revision.createdBy },
    })),
    outputs: row.outputs.map((output) => ({
      id: output.id,
      revision: output.revision,
      purpose: output.purpose,
      sequence: output.sequence,
      reason: output.reason,
      createdAt: output.createdAt.toISOString(),
      createdBy: { ...output.createdBy },
    })),
  };
}
