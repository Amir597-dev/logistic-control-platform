import type {
  ContainerSize,
  OrderCharges,
  OrderDetail,
  OrderStatusChange,
  OrderSummary,
  ShipmentProgress,
} from '@lcs/contracts';

import { dateOnlyFromDb } from '../../lib/dates.js';
import { moneyToString } from '../../lib/persistence.js';
import { Prisma } from '../../lib/prisma.js';
import { compareChargeKinds, sumAmounts } from './order-charges.js';
import { orderEditRules } from './order-status.js';

/** Relations every order response needs. */
export const SUMMARY_INCLUDE = {
  customer: { select: { id: true, code: true, customerName: true, companyName: true } },
  agent: { select: { id: true, code: true, name: true } },
} as const satisfies Prisma.OrderInclude;

const USER_REF = { select: { id: true, displayName: true } } as const;

/** Relations of the order detail: active containers, charges in force, status history. */
export const DETAIL_INCLUDE = {
  ...SUMMARY_INCLUDE,
  containers: {
    where: { removedAt: null },
    orderBy: [{ size: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  },
  charges: {
    where: { supersededAt: null },
    include: { rate: { select: { effectiveDate: true } } },
  },
  statusChanges: {
    orderBy: [{ changedAt: 'asc' }, { id: 'asc' }],
    include: { changedBy: USER_REF },
  },
  createdBy: USER_REF,
  updatedBy: USER_REF,
} as const satisfies Prisma.OrderInclude;

export type SummaryRow = Prisma.OrderGetPayload<{ include: typeof SUMMARY_INCLUDE }>;
export type DetailRow = Prisma.OrderGetPayload<{ include: typeof DETAIL_INCLUDE }>;
export type ContainerRow = DetailRow['containers'][number];
type ChargeRow = DetailRow['charges'][number];

/** Bulk quantities and weights at database precision ("1000.0000"). */
export function decimalToString(value: Prisma.Decimal): string {
  return value.toFixed(4);
}

/**
 * Planned, shipped and remaining amounts. Shipped amounts come from posted
 * waybills, which arrive in Phase 6; until then nothing has shipped.
 */
export function shipmentProgress(row: SummaryRow): ShipmentProgress {
  if (row.shipmentType === 'CONTAINER') {
    const planned = String((row.planned20ft ?? 0) + (row.planned40ft ?? 0));
    return { unit: 'CONTAINER', planned, shipped: '0', remaining: planned };
  }
  const planned = row.bulkQuantity ?? new Prisma.Decimal(0);
  return {
    unit: row.bulkQuantityUnit ?? 'MT',
    planned: decimalToString(planned),
    shipped: decimalToString(new Prisma.Decimal(0)),
    remaining: decimalToString(planned),
  };
}

export function toSummary(row: SummaryRow, chargesTotalUsd: Prisma.Decimal): OrderSummary {
  return {
    id: row.id,
    orderNumber: row.orderNumber,
    orderDate: dateOnlyFromDb(row.orderDate),
    status: row.status,
    shipmentType: row.shipmentType,
    customer: { ...row.customer },
    agent: { ...row.agent },
    goodsDescription: row.goodsDescription,
    bulk:
      row.shipmentType === 'BULK' &&
      row.bulkQuantity !== null &&
      row.bulkQuantityUnit !== null &&
      row.bulkWeightTons !== null
        ? {
            quantity: decimalToString(row.bulkQuantity),
            quantityUnit: row.bulkQuantityUnit,
            // Stored to 3 decimals (the database checks it), as it is entered.
            weightTons: row.bulkWeightTons.toFixed(3),
          }
        : null,
    containerPlan:
      row.shipmentType === 'CONTAINER'
        ? { planned20ft: row.planned20ft ?? 0, planned40ft: row.planned40ft ?? 0 }
        : null,
    progress: shipmentProgress(row),
    chargesTotalUsd: moneyToString(chargesTotalUsd),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
  };
}

export function toCharges(rows: readonly ChargeRow[]): OrderCharges {
  const lines = [...rows]
    .sort((a, b) => compareChargeKinds(a.kind, b.kind))
    .map((row) => ({
      kind: row.kind,
      quantity: decimalToString(row.quantity),
      rateUsd: moneyToString(row.rateUsd),
      amountUsd: moneyToString(row.amountUsd),
      rateEffectiveDate: dateOnlyFromDb(row.rate.effectiveDate),
    }));
  return {
    lines,
    totalUsd: moneyToString(sumAmounts(rows.map((row) => row.amountUsd))),
  };
}

export function toDetail(row: DetailRow): OrderDetail {
  const charges = toCharges(row.charges);
  const statusHistory: OrderStatusChange[] = row.statusChanges.map((change) => ({
    fromStatus: change.fromStatus,
    toStatus: change.toStatus,
    changedAt: change.changedAt.toISOString(),
    changedBy: change.changedBy ? { ...change.changedBy } : null,
    reason: change.reason,
  }));
  return {
    ...toSummary(row, new Prisma.Decimal(charges.totalUsd)),
    remarks: row.remarks,
    editable: orderEditRules(row.status),
    containers: row.containers.map((container) => ({
      id: container.id,
      containerNumber: container.containerNumber,
      sealNumber: container.sealNumber,
      size: container.size,
      weightKg: decimalToString(container.weightKg),
      // Waybills arrive in Phase 6.
      waybillNumber: null,
    })),
    charges,
    statusHistory,
    createdBy: { ...row.createdBy },
    updatedBy: { ...row.updatedBy },
  };
}

/** Audit view of a container: "MSCU-663201-4 / SEAL-1 / FT40 / 21800 kg". */
export function containerSummary(container: {
  readonly containerNumber: string;
  readonly sealNumber: string;
  readonly size: ContainerSize;
  readonly weightKg: Prisma.Decimal | string;
}): string {
  const weight = new Prisma.Decimal(container.weightKg).toFixed();
  return `${container.containerNumber} / ${container.sealNumber} / ${container.size} / ${weight} kg`;
}
