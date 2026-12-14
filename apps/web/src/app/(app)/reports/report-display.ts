import {
  BULK_QUANTITY_UNIT_LABELS,
  type OrderProgress,
  REPORT_EXPORT_STATUS_LABELS,
  type ReportExportStatus,
  type ReportType,
} from '@lcs/contracts';

import { formatDecimal } from '../../../lib/format';

export {
  formatCents,
  formatMoney,
  formatSignedUsd,
  formatUsd,
  isNegative,
  rateShort,
} from '../finance/finance-display';

/** API paths. */
export const REPORTS_API = '/reports';
export const EXPORTS_API = '/reports/exports';
export const DASHBOARDS_API = '/dashboards';

/** Screen routes. */
export const REPORT_ROUTES = {
  overview: '/reports/overview',
  orderDashboard: '/reports/order-dashboard',
  financial: '/reports/financial',
  customerTransactions: '/reports/financial/customer-transactions',
  employeeTransactions: '/reports/financial/employee-transactions',
  operationExpenses: '/reports/financial/operation-expenses',
  expensesByOrder: '/reports/financial/expenses-by-order',
  generated: '/reports/generated',
} as const;

/** Where each report type opens (the customer operation report needs its order). */
export function reportRoute(type: ReportType, parameters: Record<string, unknown>): string {
  switch (type) {
    case 'ORDER_DASHBOARD':
      return REPORT_ROUTES.orderDashboard;
    case 'CUSTOMER_TRANSACTIONS':
      return `${REPORT_ROUTES.customerTransactions}${routeQuery(parameters, ['customerId', 'from', 'to'])}`;
    case 'EMPLOYEE_TRANSACTIONS':
      return `${REPORT_ROUTES.employeeTransactions}${routeQuery(parameters, ['employeeId', 'from', 'to'])}`;
    case 'OPERATION_EXPENSES':
      return REPORT_ROUTES.operationExpenses;
    case 'EXPENSES_BY_ORDER':
      return REPORT_ROUTES.expensesByOrder;
    case 'CUSTOMER_OPERATION':
      return typeof parameters.orderId === 'string'
        ? `${REPORT_ROUTES.expensesByOrder}/${parameters.orderId}`
        : REPORT_ROUTES.expensesByOrder;
  }
}

/** API dates have an exclusive end; the screens show and store the last day. */
function routeQuery(parameters: Record<string, unknown>, names: readonly string[]): string {
  const search = new URLSearchParams();
  for (const name of names) {
    const value = parameters[name];
    if (typeof value !== 'string') continue;
    search.set(name, name === 'to' ? previousDay(value) : value);
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export function previousDay(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

/** The first day of the current month and today (Addis Ababa): financial reports' default. */
export function monthToDate(today: string): { readonly from: string; readonly to: string } {
  return { from: `${today.slice(0, 8)}01`, to: today };
}

export const EXPORT_STATUS_CLASS: Readonly<Record<ReportExportStatus, string>> = {
  QUEUED: 'status-processing',
  RUNNING: 'status-processing',
  READY: 'status-completed',
  FAILED: 'status-danger',
};

export function exportStatusLabel(status: ReportExportStatus, progress: number): string {
  return status === 'RUNNING'
    ? `${REPORT_EXPORT_STATUS_LABELS.RUNNING} (${String(progress)}%)`
    : REPORT_EXPORT_STATUS_LABELS[status];
}

/** "2x20ft, 1x40ft" / "Bulk 1,000 MT" (templates' Shipment column). */
export function shipmentText(progress: OrderProgress): string {
  if (progress.shipmentType === 'CONTAINER') {
    const parts: string[] = [];
    if (progress.planned20ft) parts.push(`${String(progress.planned20ft)}x20ft`);
    if (progress.planned40ft) parts.push(`${String(progress.planned40ft)}x40ft`);
    return parts.join(', ') || 'Container';
  }
  return `Bulk ${quantityText(progress.planned)} ${progress.bulkUnit ?? ''}`.trim();
}

/** "1,000" / "12.5". */
export function quantityText(value: string): string {
  return formatDecimal(value, 0);
}

/** Unit of planned / waybilled / remaining: containers, or the bulk unit. */
export function progressUnit(progress: OrderProgress): string {
  return progress.shipmentType === 'CONTAINER'
    ? 'containers'
    : progress.bulkUnit
      ? BULK_QUANTITY_UNIT_LABELS[progress.bulkUnit]
      : '';
}

/** Share in percent for bars (never more than 100). */
export function share(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.min(100, Math.max(0, (part / whole) * 100));
}

/** "10:42" in Addis Ababa: the "Updated" stamp of dashboards. */
export function timeOfDay(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Addis_Ababa',
  }).format(new Date(iso));
}

/** Relative age for activity strips: "10:36" today, else "12 Dec, 10:36". */
export function activityTime(iso: string, today: string): string {
  const date = new Date(iso);
  const day = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Africa/Addis_Ababa',
  }).format(date);
  const time = timeOfDay(iso);
  if (day === today) return time;
  const label = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Africa/Addis_Ababa',
  }).format(date);
  return `${label}, ${time}`;
}

/** "1 order" / "3 orders". */
export function countOf(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}
