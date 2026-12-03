/**
 * Main navigation from the approved templates. Only the dashboard exists in
 * this phase; later sections are listed so the layout is complete, and are
 * enabled (and filtered by permission) as their phases are delivered.
 */
export interface NavigationItem {
  readonly label: string;
  readonly href: string;
  readonly available: boolean;
}

export const NAVIGATION_ITEMS: readonly NavigationItem[] = [
  { label: 'Dashboard', href: '/', available: true },
  { label: 'Orders', href: '/orders', available: false },
  { label: 'Operations', href: '/operations', available: false },
  { label: 'Waybills', href: '/waybills', available: false },
  { label: 'Finance', href: '/finance', available: false },
  { label: 'Reports', href: '/reports', available: false },
  { label: 'Admin', href: '/admin', available: false },
];

export const UNAVAILABLE_HINT = 'Available in a later phase';

export function isActivePath(pathname: string, href: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}
