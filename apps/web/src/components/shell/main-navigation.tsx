'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { useSession } from '../../lib/session/session-provider';
import {
  isActivePath,
  NAVIGATION_ITEMS,
  navigationState,
  UNAVAILABLE_HINT,
} from './navigation-items';
import styles from './shell.module.css';

/** Desktop and tablet section navigation (hidden on mobile). */
export function MainNavigation() {
  const pathname = usePathname();
  const session = useSession();
  return (
    <nav className="app-navigation desktop-navigation" aria-label="Main">
      {NAVIGATION_ITEMS.map((item) => {
        const state = navigationState(item, session);
        if (state === 'hidden') return null;
        if (state === 'unavailable') {
          return (
            <span
              key={item.href}
              className={`nav-link ${styles.navUnavailable}`}
              aria-disabled="true"
              title={UNAVAILABLE_HINT}
            >
              {item.label}
            </span>
          );
        }
        const active = isActivePath(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`nav-link${active ? ' is-active' : ''}`}
            aria-current={active ? 'page' : undefined}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
