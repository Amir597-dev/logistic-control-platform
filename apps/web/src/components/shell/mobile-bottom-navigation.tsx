'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

import { DocumentLinesIcon, GridIcon, LayersIcon, MoreIcon } from '../icons';
import { useSession } from '../../lib/session/session-provider';
import {
  isActivePath,
  NAVIGATION_ITEMS,
  navigationState,
  UNAVAILABLE_HINT,
} from './navigation-items';
import styles from './shell.module.css';

const ITEMS: readonly {
  label: string;
  href: string;
  available: boolean;
  icon: ReactNode;
}[] = [
  { label: 'Dashboard', href: '/', available: true, icon: <GridIcon size={24} /> },
  { label: 'Orders', href: '/orders', available: false, icon: <DocumentLinesIcon size={24} /> },
  { label: 'Operations', href: '/operations', available: false, icon: <LayersIcon size={24} /> },
  { label: 'More', href: '/more', available: true, icon: <MoreIcon size={24} /> },
];

/** Bottom tab bar shown on mobile only (see .mobile-bottom-navigation). */
export function MobileBottomNavigation() {
  const pathname = usePathname();
  const session = useSession();
  // "More" lists the delivered sections (master data, admin); without any it stays disabled.
  const hasMore = NAVIGATION_ITEMS.some(
    (item) => item.tabs && navigationState(item, session) === 'link',
  );
  return (
    <nav className="mobile-bottom-navigation" aria-label="Main">
      {ITEMS.map((original) => {
        const item = original.href === '/more' ? { ...original, available: hasMore } : original;
        const content = (
          <>
            {item.icon}
            <span>{item.label}</span>
          </>
        );
        if (!item.available) {
          return (
            <span
              key={item.href}
              className={`${styles.bottomItem} ${styles.navUnavailable}`}
              aria-disabled="true"
              title={UNAVAILABLE_HINT}
            >
              {content}
            </span>
          );
        }
        const active =
          item.href === '/more'
            ? [
                '/more',
                ...NAVIGATION_ITEMS.filter((section) => section.tabs).map(
                  (section) => section.href,
                ),
              ].some((href) => isActivePath(pathname, href))
            : isActivePath(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`${styles.bottomItem}${active ? ` ${styles.bottomItemActive}` : ''}`}
            aria-current={active ? 'page' : undefined}
          >
            {content}
          </Link>
        );
      })}
    </nav>
  );
}
