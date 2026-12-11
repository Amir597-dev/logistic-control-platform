'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useState } from 'react';

import { useSession } from '../../lib/session/session-provider';
import { BellIcon, CloseIcon, MenuIcon, SearchIcon } from '../icons';
import { CreateMenu } from './create-menu';
import {
  isActivePath,
  NAVIGATION_ITEMS,
  navigationState,
  UNAVAILABLE_HINT,
} from './navigation-items';
import styles from './shell.module.css';
import { UserMenu } from './user-menu';

interface AppHeaderProps {
  readonly displayName: string;
  readonly username: string;
  readonly departmentName: string;
  /** Pre-formatted in Africa/Addis_Ababa by the server, e.g. "Wed, 2 Dec 2026". */
  readonly todayLabel: string;
}

/**
 * Top bar from the templates. The user menu (sign out) and the Create menu
 * are live; search and notifications are shown for layout only and are
 * connected as the related modules are delivered.
 */
export function AppHeader({ displayName, username, departmentName, todayLabel }: AppHeaderProps) {
  const pathname = usePathname();
  const session = useSession();
  const menuId = useId();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  return (
    <>
      <header className={`app-header ${styles.header}`}>
        <button
          type="button"
          className={styles.menuButton}
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={menuOpen}
          aria-controls={menuId}
          onClick={() => {
            setMenuOpen((open) => !open);
          }}
        >
          {menuOpen ? <CloseIcon size={26} /> : <MenuIcon size={26} />}
        </button>

        <Link href="/" className={styles.brand}>
          <span className={styles.brandFull}>Sora General Logistics Control System</span>
          <span className={styles.brandShort}>Sora General LCS</span>
        </Link>
        <span className={styles.platformTag}>Internal Operations Platform</span>

        <div className={styles.search} title="Search is available in a later phase">
          <SearchIcon size={18} />
          <input
            type="search"
            className={styles.searchInput}
            placeholder="Search orders, operation files, customers…"
            aria-label="Search orders, operation files and customers"
            disabled
          />
        </div>

        <div className={styles.headerActions}>
          <CreateMenu />

          <button
            type="button"
            className={styles.iconButton}
            aria-label="Notifications"
            aria-disabled="true"
            title={UNAVAILABLE_HINT}
          >
            <BellIcon size={24} />
            <span className={styles.notificationDot} aria-hidden="true" />
          </button>

          <span className={styles.divider} aria-hidden="true" />

          <UserMenu displayName={displayName} username={username} departmentName={departmentName} />

          <span className={styles.divider} aria-hidden="true" />

          <div className={styles.dateBlock}>
            <span>{todayLabel}</span>
            <span className={styles.timeZone}>Africa/Addis_Ababa</span>
          </div>
        </div>
      </header>

      {menuOpen ? (
        <nav id={menuId} className={styles.drawer} aria-label="Main menu">
          {NAVIGATION_ITEMS.map((item) => {
            const state = navigationState(item, session);
            if (state === 'hidden') return null;
            if (state === 'unavailable') {
              return (
                <span
                  key={item.href}
                  className={`${styles.drawerItem} ${styles.navUnavailable}`}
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
                className={`${styles.drawerItem}${active ? ` ${styles.drawerItemActive}` : ''}`}
                aria-current={active ? 'page' : undefined}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
      ) : null}
    </>
  );
}
