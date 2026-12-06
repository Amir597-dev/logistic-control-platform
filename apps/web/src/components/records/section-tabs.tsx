'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { useSession } from '../../lib/session/session-provider';
import styles from './records.module.css';
import { canOpenTab, type SectionTab } from './section-tab-model';

/** Sub-navigation of a section, limited to the pages the user may open. */
export function SectionTabs({
  label,
  tabs,
}: {
  readonly label: string;
  readonly tabs: readonly SectionTab[];
}) {
  const pathname = usePathname();
  const session = useSession();
  return (
    <nav className={styles.tabs} aria-label={label}>
      {tabs
        .filter((tab) => canOpenTab(tab, session))
        .map((tab) => {
          const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={`${styles.tab}${active ? ` ${styles.tabActive}` : ''}`}
              aria-current={active ? 'page' : undefined}
            >
              {tab.label}
            </Link>
          );
        })}
    </nav>
  );
}
