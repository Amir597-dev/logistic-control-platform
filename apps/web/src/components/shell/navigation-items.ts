import type { ModuleId, PermissionCode } from '@lcs/contracts';

import {
  ADMIN_TABS,
  canOpenTab,
  FINANCE_TABS,
  MASTER_DATA_TABS,
  OPERATION_TABS,
  ORDER_TABS,
  REPORT_TABS,
  WAYBILL_TABS,
  type SectionAccess,
  type SectionTab,
} from '../records/section-tab-model';

/**
 * Main navigation from the approved templates. Delivered sections list their
 * tabs and appear only for users who can open at least one of them; sections
 * of later phases are shown disabled so the layout stays complete.
 */
export interface NavigationItem {
  readonly label: string;
  readonly href: string;
  /** Present for delivered sections: the pages the section is made of. */
  readonly tabs?: readonly SectionTab[];
  /** Always reachable (the dashboard). */
  readonly always?: boolean;
  /**
   * The module of a section from the approved layout: while it is switched
   * off the section stays in place, disabled, like sections of later phases.
   * Without it a switched-off section is hidden (master data, ADR 0005).
   */
  readonly module?: ModuleId;
  /** Has its own entry in the mobile bottom bar, so "More" leaves it out. */
  readonly inBottomBar?: boolean;
}

export const NAVIGATION_ITEMS: readonly NavigationItem[] = [
  { label: 'Dashboard', href: '/', always: true },
  { label: 'Orders', href: '/orders', tabs: ORDER_TABS, module: 'orders', inBottomBar: true },
  {
    label: 'Operations',
    href: '/operations',
    tabs: OPERATION_TABS,
    module: 'operations',
    inBottomBar: true,
  },
  {
    label: 'Waybills',
    href: '/waybills',
    tabs: WAYBILL_TABS,
    module: 'waybills',
    inBottomBar: true,
  },
  { label: 'Finance', href: '/finance', tabs: FINANCE_TABS, module: 'finance' },
  { label: 'Reports', href: '/reports', tabs: REPORT_TABS, module: 'reports' },
  { label: 'Master data', href: '/master-data', tabs: MASTER_DATA_TABS },
  { label: 'Admin', href: '/admin', tabs: ADMIN_TABS },
];

export type NavigationState = 'link' | 'unavailable' | 'hidden';

/** Link when the user can open the section, hidden when they cannot, disabled when not delivered yet. */
export function navigationState(item: NavigationItem, access: SectionAccess): NavigationState {
  if (item.always) return 'link';
  if (!item.tabs) return 'unavailable';
  if (item.module && !access.modules.includes(item.module)) return 'unavailable';
  return item.tabs.some((tab) => canOpenTab(tab, access)) ? 'link' : 'hidden';
}

/** Delivered sections the mobile "More" tab lists: those without their own bottom-bar entry. */
export function moreSections(access: SectionAccess): readonly NavigationItem[] {
  return NAVIGATION_ITEMS.filter(
    (item) => item.tabs && !item.inBottomBar && navigationState(item, access) === 'link',
  );
}

export const UNAVAILABLE_HINT = 'Available in a later phase';

export function isActivePath(pathname: string, href: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * Header "Create" menu (client "New" menu): opens the screen with its entry
 * form open for a new record (`?form=new`, see useInlineForm).
 */
export interface CreateItem {
  readonly label: string;
  readonly href: string;
  readonly permission: PermissionCode;
  /** A further permission the screen needs, e.g. reading orders to open the order pages. */
  readonly alsoNeeds?: PermissionCode;
  readonly module?: ModuleId;
}

export const CREATE_ITEMS: readonly CreateItem[] = [
  {
    label: 'Customer',
    href: '/master-data/customers?form=new',
    permission: 'customers.manage',
    module: 'master-data',
  },
  {
    label: 'Order',
    href: '/orders/new',
    permission: 'orders.manage',
    alsoNeeds: 'orders.view',
    module: 'orders',
  },
  {
    label: 'Quick payment',
    href: '/operations/quick',
    permission: 'operations.manage',
    alsoNeeds: 'operations.view',
    module: 'operations',
  },
  {
    label: 'Operation',
    href: '/operations/new',
    permission: 'operations.manage',
    alsoNeeds: 'operations.view',
    module: 'operations',
  },
  {
    label: 'Waybill',
    href: '/waybills/new',
    permission: 'waybills.manage',
    alsoNeeds: 'waybills.view',
    module: 'waybills',
  },
  {
    label: 'Deposit',
    href: '/finance/deposits/new',
    permission: 'finance.post',
    alsoNeeds: 'finance.view',
    module: 'finance',
  },
  {
    label: 'Expense',
    href: '/finance/expenses/new',
    permission: 'finance.post',
    alsoNeeds: 'finance.view',
    module: 'finance',
  },
  {
    label: 'Invoice',
    href: '/finance/invoices/new',
    permission: 'invoices.manage',
    alsoNeeds: 'invoices.view',
    module: 'finance',
  },
  {
    label: 'Employee',
    href: '/master-data/employees?form=new',
    permission: 'employees.manage',
    module: 'master-data',
  },
  {
    label: 'Agent',
    href: '/master-data/agents?form=new',
    permission: 'agents.manage',
    module: 'master-data',
  },
  {
    label: 'Expense type',
    href: '/master-data/expense-types?form=new',
    permission: 'expense-types.manage',
    module: 'master-data',
  },
  {
    label: 'Exchange rate',
    href: '/admin/exchange-rates?form=new',
    permission: 'exchange-rates.manage',
    module: 'master-data',
  },
  {
    label: 'Charge rate',
    href: '/admin/charge-rates?form=new',
    permission: 'charge-rates.manage',
    module: 'master-data',
  },
  { label: 'User', href: '/admin/users?form=new', permission: 'users.manage' },
  { label: 'Department', href: '/admin/departments?form=new', permission: 'departments.manage' },
];

export function createItemsFor(access: SectionAccess): readonly CreateItem[] {
  return CREATE_ITEMS.filter(
    (item) =>
      access.permissions.includes(item.permission) &&
      (!item.alsoNeeds || access.permissions.includes(item.alsoNeeds)) &&
      (!item.module || access.modules.includes(item.module)),
  );
}
