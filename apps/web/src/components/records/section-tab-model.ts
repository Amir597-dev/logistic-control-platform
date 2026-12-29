import type { ModuleId, PermissionCode } from '@lcs/contracts';

export interface SectionTab {
  readonly label: string;
  readonly href: string;
  /** Beside the page's title, in sections framed by `SectionFrame`. */
  readonly subtitle?: string;
  /** Shown when the user holds any of these permissions. */
  readonly anyOf: readonly PermissionCode[];
  /** Shown only while this module is switched on (its API paths answer 404 otherwise). */
  readonly module?: ModuleId;
  /** The page's primary action in the section header, e.g. "New customer". */
  readonly add?: { readonly label: string; readonly permission: PermissionCode };
}

/** What decides tab visibility; an `AuthSession` satisfies it. */
export interface SectionAccess {
  readonly permissions: readonly PermissionCode[];
  readonly modules: readonly ModuleId[];
}

export function canOpenTab(tab: SectionTab, access: SectionAccess): boolean {
  if (tab.module && !access.modules.includes(tab.module)) return false;
  return tab.anyOf.some((code) => access.permissions.includes(code));
}

/** The tab a path belongs to (its own page or a page below it). */
export function tabForPath(tabs: readonly SectionTab[], pathname: string): SectionTab | undefined {
  return tabs.find((tab) => pathname === tab.href || pathname.startsWith(`${tab.href}/`));
}

/** The header action of the current tab, when the user may use it. */
export function addActionFor(
  tabs: readonly SectionTab[],
  pathname: string,
  access: SectionAccess,
): SectionTab['add'] {
  const tab = tabForPath(tabs, pathname);
  if (!tab?.add || !canOpenTab(tab, access)) return undefined;
  return access.permissions.includes(tab.add.permission) ? tab.add : undefined;
}

/** The first tab the user may open, for section index redirects. */
export function firstPermittedTab(
  tabs: readonly SectionTab[],
  access: SectionAccess,
): SectionTab | undefined {
  return tabs.find((tab) => canOpenTab(tab, access));
}

/**
 * Orders (client "New > Order"): one list page with its own new, detail and
 * edit routes, so the section shows no tab bar.
 */
export const ORDER_TABS: readonly SectionTab[] = [
  {
    label: 'Orders',
    href: '/orders',
    anyOf: ['orders.view'],
    module: 'orders',
    add: { label: 'New order', permission: 'orders.manage' },
  },
];

/** Operations (client "Management > Operation"; Phase 5). */
export const OPERATION_TABS: readonly SectionTab[] = [
  {
    label: 'Operations',
    href: '/operations',
    anyOf: ['operations.view'],
    module: 'operations',
    add: { label: 'New operation', permission: 'operations.manage' },
  },
];

/** Waybills (client "Management > Waybill"; Phase 6). */
export const WAYBILL_TABS: readonly SectionTab[] = [
  {
    label: 'Waybills',
    href: '/waybills',
    anyOf: ['waybills.view'],
    module: 'waybills',
    add: { label: 'New waybill', permission: 'waybills.manage' },
  },
];

/**
 * Finance (Phase 7; client "Deposit" menu, "Customer / Employee Expense" and
 * "Invoicing and Payment"): the ledger, internal invoices and the exchange-rate
 * history the ledger converts with. The header actions are page buttons.
 */
export const FINANCE_TABS: readonly SectionTab[] = [
  { label: 'Ledger', href: '/finance/ledger', anyOf: ['finance.view'], module: 'finance' },
  { label: 'Invoices', href: '/finance/invoices', anyOf: ['invoices.view'], module: 'finance' },
  {
    label: 'Exchange rate history',
    href: '/finance/exchange-rates',
    anyOf: ['exchange-rates.view'],
    module: 'finance',
  },
];

/** Every report code: the shared report pages (overview, generated reports). */
const ANY_REPORT: readonly PermissionCode[] = [
  'reports.order-dashboard',
  'reports.customer-transactions',
  'reports.employee-transactions',
  'reports.operation-expenses',
  'reports.expenses-by-order',
  'reports.customer-operation',
];

/**
 * Reports (Phase 8; client "Report" menu; ADR 0010): one permission code per
 * report. The header actions (Print, Export PDF) are page buttons.
 */
export const REPORT_TABS: readonly SectionTab[] = [
  { label: 'Overview', href: '/reports/overview', anyOf: ANY_REPORT, module: 'reports' },
  {
    label: 'Order dashboard',
    href: '/reports/order-dashboard',
    anyOf: ['reports.order-dashboard'],
    module: 'reports',
  },
  {
    label: 'Financial reports',
    href: '/reports/financial',
    anyOf: ANY_REPORT.filter((code) => code !== 'reports.order-dashboard'),
    module: 'reports',
  },
  { label: 'Generated reports', href: '/reports/generated', anyOf: ANY_REPORT, module: 'reports' },
];

/** Master data (client "New" menu). */
export const MASTER_DATA_TABS: readonly SectionTab[] = [
  {
    label: 'Customers',
    href: '/master-data/customers',
    subtitle: 'Manage customers and their File Number initials',
    anyOf: ['customers.view'],
    module: 'master-data',
    add: { label: 'New customer', permission: 'customers.manage' },
  },
  {
    label: 'Employees',
    href: '/master-data/employees',
    subtitle: 'Manage employees, their departments and salaries',
    anyOf: ['employees.view'],
    module: 'master-data',
    add: { label: 'New employee', permission: 'employees.manage' },
  },
  {
    label: 'Agents',
    href: '/master-data/agents',
    subtitle: 'Manage the shipping agents used on orders',
    anyOf: ['agents.view'],
    module: 'master-data',
    add: { label: 'New agent', permission: 'agents.manage' },
  },
  {
    label: 'Expense types',
    href: '/master-data/expense-types',
    subtitle: 'Manage the expense types used on operations and expenses',
    anyOf: ['expense-types.view'],
    module: 'master-data',
    add: { label: 'New expense type', permission: 'expense-types.manage' },
  },
];

/** Administration (client "Setup" menu and "New > User / Department"). */
export const ADMIN_TABS: readonly SectionTab[] = [
  {
    label: 'Company',
    href: '/admin/company',
    subtitle: 'Company details and bank accounts',
    anyOf: ['company.view'],
    module: 'master-data',
  },
  {
    label: 'Exchange rates',
    href: '/admin/exchange-rates',
    subtitle: 'Record the rates amounts are converted to USD with',
    anyOf: ['exchange-rates.view'],
    module: 'master-data',
    add: { label: 'Record rate', permission: 'exchange-rates.manage' },
  },
  {
    label: 'Charge rates',
    href: '/admin/charge-rates',
    subtitle: 'Record the rates of the automatic order charges',
    anyOf: ['charge-rates.view'],
    module: 'master-data',
    add: { label: 'Record rate', permission: 'charge-rates.manage' },
  },
  {
    label: 'Users',
    href: '/admin/users',
    subtitle: 'Manage user accounts and access',
    anyOf: ['users.view'],
    add: { label: 'New user', permission: 'users.manage' },
  },
  {
    label: 'Departments',
    href: '/admin/departments',
    subtitle: 'Manage the departments of users and employees',
    anyOf: ['departments.view'],
    add: { label: 'New department', permission: 'departments.manage' },
  },
  {
    label: 'User roles',
    href: '/admin/user-roles',
    subtitle: 'Choose what each department may see and do',
    anyOf: ['department-permissions.manage', 'departments.view'],
  },
  {
    label: 'Audit log',
    href: '/admin/audit',
    subtitle: 'Who did what and when',
    anyOf: ['audit.view'],
  },
];
