import {
  type LedgerAccountType,
  type LedgerDocument,
  type LedgerEntryKind,
  type LedgerEntrySummary,
  type OrderChargeKind,
  isManualEntryKind,
} from '@lcs/contracts';

import { dateOnlyFromDb } from '../../lib/dates.js';
import { moneyToString, rateToString } from '../../lib/persistence.js';
import type { Prisma } from '../../lib/prisma.js';
import { signedUsd } from './conversion.js';

const USER_SELECT = { select: { id: true, displayName: true } } as const;

export const SUMMARY_INCLUDE = {
  customer: {
    select: { id: true, code: true, companyName: true, customerName: true, archivedAt: true },
  },
  employee: {
    select: {
      id: true,
      code: true,
      fullName: true,
      archivedAt: true,
      department: { select: { name: true } },
    },
  },
  postedBy: USER_SELECT,
  order: { select: { id: true, orderNumber: true } },
  operation: { select: { id: true, fileNumber: true, operationType: true } },
  orderCharge: { select: { kind: true, quantity: true, rateUsd: true } },
  reversedBy: { select: { id: true } },
  reverses: {
    select: {
      id: true,
      number: true,
      kind: true,
      accountType: true,
      orderCharge: { select: { kind: true } },
    },
  },
  payment: { select: { id: true, number: true, invoice: { select: { id: true, number: true } } } },
} as const satisfies Prisma.LedgerTransactionInclude;

export type SummaryRow = Prisma.LedgerTransactionGetPayload<{ include: typeof SUMMARY_INCLUDE }>;

export const DETAIL_INCLUDE = {
  ...SUMMARY_INCLUDE,
  expenseType: { select: { id: true, name: true } },
  exchangeRate: { select: { effectiveDate: true, recordedBy: { select: { displayName: true } } } },
  document: true,
  // The invoice that bills a Finance expense (ADR 0015).
  invoiceLines: {
    where: { invoice: { is: { status: { not: 'CANCELLED' } } } },
    select: { invoice: { select: { number: true } } },
  },
  operation: { select: { id: true, fileNumber: true, operationType: true } },
  reversedBy: {
    select: {
      id: true,
      number: true,
      reversalReason: true,
      reversalExplanation: true,
      transactionDate: true,
      postedAt: true,
      postedBy: USER_SELECT,
    },
  },
} as const satisfies Prisma.LedgerTransactionInclude;

export type DetailRow = Prisma.LedgerTransactionGetPayload<{ include: typeof DETAIL_INCLUDE }>;

const ACCOUNT_WORDS: Readonly<Record<LedgerAccountType, string>> = {
  CUSTOMER: 'Customer',
  EMPLOYEE: 'Employee',
};

/**
 * The transaction type as the templates name it: "Customer Deposit",
 * "Employee Expense", "File Cost", "Service Charge", "Operation Expense",
 * "Invoice Payment", or the reversed entry's type with "Reversal".
 */
export function entryTypeLabel(entry: {
  readonly kind: LedgerEntryKind;
  readonly accountType: LedgerAccountType;
  readonly chargeKind?: OrderChargeKind | null | undefined;
  readonly reverses?:
    | {
        readonly kind: LedgerEntryKind;
        readonly accountType: LedgerAccountType;
        readonly chargeKind?: OrderChargeKind | null | undefined;
      }
    | null
    | undefined;
}): string {
  switch (entry.kind) {
    case 'DEPOSIT':
      return `${ACCOUNT_WORDS[entry.accountType]} Deposit`;
    case 'EXPENSE':
      return `${ACCOUNT_WORDS[entry.accountType]} Expense`;
    case 'ORDER_CHARGE':
      return entry.chargeKind === 'FILE_COST' ? 'File Cost' : 'Service Charge';
    case 'OPERATION_EXPENSE':
      return 'Operation Expense';
    case 'OPERATION_ADJUSTMENT':
      return 'Operation Adjustment';
    case 'INVOICE_PAYMENT':
      return 'Invoice Payment';
    case 'REVERSAL':
      return entry.reverses ? `${entryTypeLabel(entry.reverses)} Reversal` : 'Reversal';
  }
}

export function rowTypeLabel(row: SummaryRow): string {
  return entryTypeLabel({
    kind: row.kind,
    accountType: row.accountType,
    chargeKind: row.orderCharge?.kind ?? null,
    reverses: row.reverses
      ? {
          kind: row.reverses.kind,
          accountType: row.reverses.accountType,
          chargeKind: row.reverses.orderCharge?.kind ?? null,
        }
      : null,
  });
}

/** The reference column of the ledger list. */
export function entryReference(row: SummaryRow): string | null {
  switch (row.kind) {
    case 'DEPOSIT':
      return row.bankReference ? `Bank ${row.bankReference}` : 'Cash receipt';
    case 'EXPENSE':
      if (row.order) {
        return row.operation
          ? `${row.order.orderNumber} / ${row.operation.fileNumber}`
          : row.order.orderNumber;
      }
      return row.bankReference ? `Bank ${row.bankReference}` : null;
    case 'ORDER_CHARGE':
      return row.order?.orderNumber ?? null;
    case 'OPERATION_EXPENSE':
    case 'OPERATION_ADJUSTMENT':
      return row.operation?.fileNumber ?? null;
    case 'INVOICE_PAYMENT':
      return row.payment ? `${row.payment.invoice.number} / ${row.payment.number}` : null;
    case 'REVERSAL':
      return row.reverses ? `Reverses ${row.reverses.number}` : null;
  }
}

export function accountOf(row: SummaryRow): LedgerEntrySummary['account'] {
  if (row.accountType === 'CUSTOMER' && row.customer) {
    return {
      accountType: 'CUSTOMER',
      id: row.customer.id,
      code: row.customer.code,
      name: row.customer.companyName,
      secondary: row.customer.customerName,
      archived: row.customer.archivedAt !== null,
    };
  }
  if (row.employee) {
    return {
      accountType: 'EMPLOYEE',
      id: row.employee.id,
      code: row.employee.code,
      name: row.employee.fullName,
      secondary: row.employee.department.name,
      archived: row.employee.archivedAt !== null,
    };
  }
  throw new Error(`Ledger entry ${row.number} has no account`);
}

/** Posted by its source (order charge, operation) rather than on the finance screens (ADR 0009). */
export function isAutomaticEntry(row: {
  readonly kind: LedgerEntryKind;
  readonly reversalReason: string | null;
}): boolean {
  if (row.kind === 'REVERSAL') return row.reversalReason === 'SOURCE_CORRECTED';
  return !isManualEntryKind(row.kind);
}

export function toSummary(row: SummaryRow): LedgerEntrySummary {
  return {
    id: row.id,
    number: row.number,
    account: accountOf(row),
    kind: row.kind,
    typeLabel: rowTypeLabel(row),
    direction: row.direction,
    transactionDate: dateOnlyFromDb(row.transactionDate),
    currency: row.currency,
    amount: moneyToString(row.amount),
    unitsPerUsd: rateToString(row.unitsPerUsd),
    amountUsd: moneyToString(row.amountUsd),
    signedUsd: moneyToString(signedUsd(row.direction, row.amountUsd)),
    reference: entryReference(row),
    status: row.reversedBy ? 'REVERSED' : 'POSTED',
    automatic: isAutomaticEntry(row),
    postedAt: row.postedAt.toISOString(),
    postedBy: row.postedBy,
  };
}

export function toDocument(
  document: {
    readonly id: string;
    readonly fileName: string;
    readonly contentType: string;
    readonly sizeBytes: number;
    readonly uploadedAt: Date;
  } | null,
): LedgerDocument | null {
  if (!document) return null;
  return {
    id: document.id,
    fileName: document.fileName,
    contentType: document.contentType,
    sizeBytes: document.sizeBytes,
    uploadedAt: document.uploadedAt.toISOString(),
  };
}
