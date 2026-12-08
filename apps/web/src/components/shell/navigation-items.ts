import type { ModuleId, PermissionCode } from '@lcs/contracts';

import {
  ADMIN_TABS,
  canOpenTab,
  MASTER_DATA_TABS,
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
}

export const NAVIGATION_ITEMS: readonly NavigationItem[] = [
  { label: 'Dashboard', href: '/', always: true },
  { label: 'Orders', href: '/orders' },
  { label: 'Operations', href: '/operations' },
  { label: 'Waybills', href: '/waybills' },
  { label: 'Finance', href: '/finance' },
  { label: 'Reports', href: '/reports' },
  { label: 'Master data', href: '/master-data', tabs: MASTER_DATA_TABS },
  { label: 'Admin', href: '/admin', tabs: ADMIN_TABS },
];

export type NavigationState = 'link' | 'unavailable' | 'hidden';

/** Link when the user can open the section, hidden when they cannot, disabled when not delivered yet. */
export function navigationState(item: NavigationItem, access: SectionAccess): NavigationState {
  if (item.always) return 'link';
  if (!item.tabs) return 'unavailable';
  return item.tabs.some((tab) => canOpenTab(tab, access)) ? 'link' : 'hidden';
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
      (!item.module || access.modules.includes(item.module)),
  );
}
