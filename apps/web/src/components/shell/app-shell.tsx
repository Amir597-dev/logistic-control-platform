import type { ReactNode } from 'react';

import { AppHeader } from './app-header';
import { MainNavigation } from './main-navigation';
import { MobileBottomNavigation } from './mobile-bottom-navigation';
import styles from './shell.module.css';

export const BUSINESS_TIME_ZONE = 'Africa/Addis_Ababa';

interface AppShellProps {
  readonly displayName: string;
  readonly username: string;
  readonly departmentName: string;
  readonly children: ReactNode;
}

/**
 * Protected application frame: header, section navigation, content, mobile tab
 * bar. The header and section navigation stay pinned to the top while the page
 * scrolls; they share one sticky container so they stay together whatever the
 * header's height.
 */
export function AppShell({ displayName, username, departmentName, children }: AppShellProps) {
  const todayLabel = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: BUSINESS_TIME_ZONE,
  }).format(new Date());

  return (
    <>
      <div className={styles.topBars}>
        <AppHeader
          displayName={displayName}
          username={username}
          departmentName={departmentName}
          todayLabel={todayLabel}
        />
        <MainNavigation />
      </div>
      <main id="main-content">{children}</main>
      <MobileBottomNavigation />
    </>
  );
}
