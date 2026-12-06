import Link from 'next/link';
import { redirect } from 'next/navigation';

import styles from '../../../components/records/records.module.css';
import { canOpenTab } from '../../../components/records/section-tab-model';
import { NAVIGATION_ITEMS, navigationState } from '../../../components/shell/navigation-items';
import { getServerSession } from '../../../lib/api/server';
import moreStyles from './more.module.css';

export const metadata = { title: 'More' };

/** Mobile "More" tab: the delivered sections and the pages of each the user may open. */
export default async function MorePage() {
  const session = await getServerSession();
  if (!session) redirect('/login');
  const sections = NAVIGATION_ITEMS.filter(
    (item) => item.tabs && navigationState(item, session) === 'link',
  );

  return (
    <div className="page-container">
      <header className={styles.sectionHeader}>
        <h1>More</h1>
      </header>
      {sections.length === 0 ? (
        <p className="helper-text">There is nothing else you can open yet.</p>
      ) : (
        <div className={moreStyles.sections}>
          {sections.map((section) => (
            <nav
              key={section.href}
              className={`panel ${moreStyles.section}`}
              aria-label={section.label}
            >
              <h2 className={styles.formTitle}>{section.label}</h2>
              <ul className={moreStyles.links}>
                {(section.tabs ?? [])
                  .filter((tab) => canOpenTab(tab, session))
                  .map((tab) => (
                    <li key={tab.href}>
                      <Link href={tab.href} className={moreStyles.link}>
                        {tab.label}
                      </Link>
                    </li>
                  ))}
              </ul>
            </nav>
          ))}
        </div>
      )}
    </div>
  );
}
