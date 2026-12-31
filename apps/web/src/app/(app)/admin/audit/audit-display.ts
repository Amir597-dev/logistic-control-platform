import {
  AUDIT_ACTION_LABELS,
  AUDIT_RECORD_TYPE_LABELS,
  BULK_QUANTITY_UNIT_LABELS,
  INSPECTION_LOCATION_LABELS,
  INVOICE_STATUS_LABELS,
  isPermissionCode,
  LEDGER_ACCOUNT_TYPE_LABELS,
  LEDGER_ENTRY_KIND_LABELS,
  OPERATION_TYPE_LABELS,
  ORDER_CATEGORY_FIELD_LABELS,
  ORDER_CATEGORY_LABELS,
  ORDER_CHARGE_LABELS,
  ORDER_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  PERMISSION_CATALOGUE,
  REPORT_EXPORT_STATUS_LABELS,
  REPORT_TYPE_LABELS,
  REVERSAL_REASON_LABELS,
  SHIPMENT_TYPE_LABELS,
  WAYBILL_STATUS_LABELS,
} from '@lcs/contracts';

import { formatDate, formatDateTime, formatDecimal } from '../../../../lib/format';

/** Reads a label without trusting that an older event uses today's codes. */
function lookUp(labels: Readonly<Record<string, string>>, code: string): string | undefined {
  return Object.hasOwn(labels, code) ? labels[code] : undefined;
}

/** "order.created" → "Order created". */
export function actionLabel(action: string): string {
  return lookUp(AUDIT_ACTION_LABELS, action) ?? action;
}

/** "ledger-transaction" → "Ledger transaction". */
export function recordTypeLabel(entityType: string): string {
  return lookUp(AUDIT_RECORD_TYPE_LABELS, entityType) ?? entityType;
}

/** Field names that do not read well when only split into words. */
const FIELD_LABELS: Readonly<Record<string, string>> = {
  ...ORDER_CATEGORY_FIELD_LABELS,
  archivedAt: 'Archived',
  copy: 'Copy number',
  hiredDate: 'Hire date',
  isPrimary: 'Primary account',
  mustChangePassword: 'Must change password',
  planned20ft: 'Planned 20 ft containers',
  planned40ft: 'Planned 40 ft containers',
  revokedSessions: 'Sessions ended',
  sizeBytes: 'Size (bytes)',
  swiftCode: 'SWIFT code',
  unitsPerUsd: 'Units per USD',
};

const UPPERCASE_WORDS = new Set(['id', 'tin', 'usd', 'djf', 'etb', 'pdf']);

/** "chargesTotalUsd" → "Charges total USD". */
export function fieldLabel(field: string): string {
  const known = lookUp(FIELD_LABELS, field);
  if (known) return known;
  const words = field
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[\s_-]+/)
    .map((word) => (UPPERCASE_WORDS.has(word) ? word.toUpperCase() : word))
    .join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const STATUS_LABELS: Readonly<Record<string, string>> = {
  ACTIVE: 'Active',
  DISABLED: 'Disabled',
  ...REPORT_EXPORT_STATUS_LABELS,
  ...INVOICE_STATUS_LABELS,
  ...WAYBILL_STATUS_LABELS,
  ...ORDER_STATUS_LABELS,
};

const ORDER_CHARGE_NAMES = Object.fromEntries(
  Object.entries(ORDER_CHARGE_LABELS).map(([kind, { name }]) => [kind, name]),
);

/** Coded values, by the field that holds them; free text never matches a code. */
const VALUE_LABELS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  accountType: LEDGER_ACCOUNT_TYPE_LABELS,
  bulkQuantityUnit: BULK_QUANTITY_UNIT_LABELS,
  category: ORDER_CATEGORY_LABELS,
  chargeKind: ORDER_CHARGE_NAMES,
  direction: { CREDIT: 'Credit', DEBIT: 'Debit' },
  inspectionLocation: INSPECTION_LOCATION_LABELS,
  kind: { ...LEDGER_ENTRY_KIND_LABELS, ...ORDER_CHARGE_NAMES },
  method: {
    ...PAYMENT_METHOD_LABELS,
    administrator: 'By an administrator',
    'server-command': 'On the server',
  },
  operationType: OPERATION_TYPE_LABELS,
  orderStatusAfter: ORDER_STATUS_LABELS,
  orderStatusBefore: ORDER_STATUS_LABELS,
  reason: {
    ...REVERSAL_REASON_LABELS,
    account_disabled: 'The account is disabled',
    department_archived: 'The department is archived',
    'employee-department-changed': 'The employee changed department',
    unknown_user: 'Unknown username',
    wrong_current_password: 'Wrong current password',
    wrong_password: 'Wrong password',
  },
  reportType: REPORT_TYPE_LABELS,
  shipmentType: SHIPMENT_TYPE_LABELS,
  status: STATUS_LABELS,
};

const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Amounts and rates are recorded with all their decimals: "30.0000". */
const LONG_DECIMAL = /^-?\d+\.\d{3,}$/;

/** A recorded value in plain words; what has no plain name is shown as recorded. */
export function valueText(field: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string') {
    if (value === '[REDACTED]') return 'Hidden';
    const labels = VALUE_LABELS[field];
    const label = labels ? lookUp(labels, value) : undefined;
    if (label) return label;
    if (isPermissionCode(value)) return PERMISSION_CATALOGUE[value].label;
    if (DATE_TIME.test(value)) return formatDateTime(value);
    if (DATE.test(value)) return formatDate(value);
    if (LONG_DECIMAL.test(value)) return formatDecimal(value);
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return '—';
    const separator = value.some((item) => typeof item === 'object') ? '; ' : ', ';
    return value.map((item) => valueText(field, item)).join(separator);
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value);
    if (entries.length === 0) return '—';
    return entries.map(([key, item]) => `${fieldLabel(key)}: ${valueText(key, item)}`).join(', ');
  }
  return JSON.stringify(value);
}
