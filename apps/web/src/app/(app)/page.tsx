import { permittedDashboards } from '@lcs/contracts';
import Link from 'next/link';
import { Suspense } from 'react';

import { ArrowRightIcon } from '../../components/icons';
import { canOpenTab } from '../../components/records/section-tab-model';
import { NAVIGATION_ITEMS } from '../../components/shell/navigation-items';
import { getServerSession } from '../../lib/api/server';
import { HomeDashboards } from './_dashboards/home-dashboards';
import styles from './reports/reports.module.css';

export const metadata = { title: 'Dashboard' };

/**
 * Home page (Phase 8; approved "Role-Specific Dashboards" templates; ADR
 * 0010): the Operations, Finance and Admin dashboards the user's codes open
 * (several: a switcher). Without any, the sections the user may open.
 */
export default async function DashboardPage() {
  const session = await getServerSession();
  const kinds = session ? permittedDashboards(session.permissions) : [];
  if (session && kinds.length > 0) {
    return (
      <Suspense>
        <HomeDashboards kinds={kinds} />
      </Suspense>
    );
  }
  const sections = session
    ? NAVIGATION_ITEMS.filter((item) => item.tabs?.some((tab) => canOpenTab(tab, session)) === true)
    : [];
  return (
    <div className="page-container">
      <header className={styles.pageHeader}>
        <div className={styles.titleBlock}>
          <h1>Welcome{session ? `, ${session.user.displayName}` : ''}</h1>
          <p className={styles.subtitle}>Sora General Logistics Control System</p>
        </div>
      </header>
      <section
        className={`panel ${styles.section} ${styles.spaced}`}
        aria-labelledby="sections-heading"
      >
        <h2 id="sections-heading" className={styles.sectionTitle}>
          Your sections
        </h2>
        {sections.length === 0 ? (
          <p className={styles.empty}>
            No section is open to your department yet. Ask an administrator to grant the permissions
            you need on User roles.
          </p>
        ) : (
          <ul className={styles.factList}>
            {sections.map((item) => (
              <li key={item.href}>
                <span>{item.label}</span>
                <Link href={item.href} className={styles.sectionLink}>
                  Open
                  <ArrowRightIcon size={18} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
