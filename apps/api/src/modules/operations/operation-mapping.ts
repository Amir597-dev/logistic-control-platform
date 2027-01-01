import {
  acceptsOperations,
  DOCUMENT_CATEGORIES,
  type DocumentPackage,
  EXPENSE_TYPE_SYSTEM_KEYS,
  type ExpenseTypeSystemKey,
  type OperationDetail,
  type OperationDocument,
  type OperationOrder,
  type OperationSummary,
  REQUIRED_DOCUMENT_CATEGORY,
} from '@lcs/contracts';

import { dateOnlyFromDb } from '../../lib/dates.js';
import { moneyToString, rateToString } from '../../lib/persistence.js';
import type { Prisma } from '../../lib/prisma.js';

const USER_REF = { select: { id: true, displayName: true } } as const;

/** Columns of an order shown in the operation screens' order bar. */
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
  customer: { select: { id: true, code: true, customerName: true, companyName: true } },
} as const satisfies Prisma.OrderSelect;

export type OrderBarRow = Prisma.OrderGetPayload<{ select: typeof ORDER_SELECT }>;

export const SUMMARY_INCLUDE = {
  order: { select: { id: true, orderNumber: true, status: true } },
  customer: { select: { id: true, code: true, companyName: true } },
  expenseType: { select: { id: true, code: true, name: true, systemKey: true } },
  paidBy: { select: { id: true, code: true, fullName: true } },
  createdBy: USER_REF,
  documents: { where: { replacedAt: null }, select: { category: true } },
} as const satisfies Prisma.OperationInclude;

export const DETAIL_INCLUDE = {
  ...SUMMARY_INCLUDE,
  order: { select: ORDER_SELECT },
  exchangeRate: { select: { effectiveDate: true } },
  documents: {
    orderBy: [{ uploadedAt: 'desc' }, { id: 'desc' }],
    include: { uploadedBy: USER_REF },
  },
  versions: { orderBy: { version: 'asc' }, include: { createdBy: USER_REF } },
} as const satisfies Prisma.OperationInclude;

export type SummaryRow = Prisma.OperationGetPayload<{ include: typeof SUMMARY_INCLUDE }>;
export type DetailRow = Prisma.OperationGetPayload<{ include: typeof DETAIL_INCLUDE }>;
type DocumentRow = DetailRow['documents'][number];

export function toOperationOrder(row: OrderBarRow): OperationOrder {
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
    acceptsOperations: acceptsOperations(row.status),
  };
}

export function documentPackage(categories: readonly { category: string }[]): DocumentPackage {
  const present = new Set(categories.map((row) => row.category));
  return {
    uploaded: DOCUMENT_CATEGORIES.filter((category) => present.has(category)).length,
    total: DOCUMENT_CATEGORIES.length,
    invoiceReady: present.has(REQUIRED_DOCUMENT_CATEGORY),
  };
}

function systemKey(value: string | null): ExpenseTypeSystemKey | null {
  return value !== null && (EXPENSE_TYPE_SYSTEM_KEYS as readonly string[]).includes(value)
    ? (value as ExpenseTypeSystemKey)
    : null;
}

/** The cost details of an operation or one of its versions (ADR 0014). */
function costDetails(
  row: Pick<SummaryRow, 'supplierReference' | 'paidTo' | 'quantity' | 'unitCostDjf'>,
) {
  return {
    supplierReference: row.supplierReference,
    paidTo: row.paidTo,
    quantity: row.quantity.toFixed(4),
    unitCostDjf: moneyToString(row.unitCostDjf),
  };
}

export function toSummary(row: SummaryRow): OperationSummary {
  return {
    id: row.id,
    fileNumber: row.fileNumber,
    order: { ...row.order },
    customer: { ...row.customer },
    operationType: row.operationType,
    operationDate: dateOnlyFromDb(row.operationDate),
    expenseType: { ...row.expenseType, systemKey: systemKey(row.expenseType.systemKey) },
    ...costDetails(row),
    amountDjf: moneyToString(row.amountDjf),
    unitsPerUsd: rateToString(row.unitsPerUsd),
    amountUsd: moneyToString(row.amountUsd),
    freeTimeDays: row.freeTimeDays,
    paidBy: { ...row.paidBy },
    documents: documentPackage(row.documents),
    createdAt: row.createdAt.toISOString(),
    createdBy: { ...row.createdBy },
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toDocument(row: DocumentRow): OperationDocument {
  return {
    id: row.id,
    category: row.category,
    fileName: row.fileName,
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    uploadedAt: row.uploadedAt.toISOString(),
    uploadedBy: { ...row.uploadedBy },
    operationVersion: row.operationVersion,
    replacedAt: row.replacedAt?.toISOString() ?? null,
  };
}

export function toDetail(row: DetailRow): OperationDetail {
  const current = row.documents.filter((document) => document.replacedAt === null);
  const order = DOCUMENT_CATEGORIES as readonly string[];
  const documents = [...current]
    .sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category))
    .map(toDocument);
  return {
    ...toSummary({ ...row, order: row.order, documents: current }),
    order: toOperationOrder(row.order),
    remarks: row.remarks,
    rateEffectiveDate: dateOnlyFromDb(row.exchangeRate.effectiveDate),
    statusEffect:
      row.orderStatusBefore === row.orderStatusAfter
        ? null
        : {
            from: row.orderStatusBefore,
            to: row.orderStatusAfter,
            changedAt: row.createdAt.toISOString(),
          },
    documents,
    documentPackage: documentPackage(current),
    documentHistory: row.documents
      .filter((document) => document.replacedAt !== null)
      .map(toDocument),
    versions: row.versions.map((version) => ({
      version: version.version,
      ...costDetails(version),
      amountDjf: moneyToString(version.amountDjf),
      unitsPerUsd: rateToString(version.unitsPerUsd),
      amountUsd: moneyToString(version.amountUsd),
      freeTimeDays: version.freeTimeDays,
      remarks: version.remarks,
      reason: version.reason,
      createdAt: version.createdAt.toISOString(),
      createdBy: { ...version.createdBy },
    })),
  };
}
