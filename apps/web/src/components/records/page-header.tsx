import type { ReactNode } from 'react';

import styles from './page-header.module.css';

/**
 * The header every list, report and dashboard page starts with: the page's
 * own name, a short subtitle, its actions on the right and, in sections made
 * of several pages, the section tabs below.
 */
export function PageHeader({
  title,
  subtitle,
  actions,
  tabs,
}: {
  readonly title: string;
  readonly subtitle?: string;
  readonly actions?: ReactNode;
  readonly tabs?: ReactNode;
}) {
  return (
    <header className={styles.header}>
      <div className={styles.titleRow}>
        <div className={styles.titleBlock}>
          <h1>{title}</h1>
          {subtitle ? <p className={styles.subtitle}>{subtitle}</p> : null}
        </div>
        {actions ? <div className={styles.actions}>{actions}</div> : null}
      </div>
      {tabs}
    </header>
  );
}
