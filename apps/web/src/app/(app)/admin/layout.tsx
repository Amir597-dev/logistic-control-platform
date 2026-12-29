import type { ReactNode } from 'react';

import { SectionFrame } from '../../../components/records/section-frame';
import { ADMIN_TABS } from '../../../components/records/section-tab-model';
import { requireAnyTab } from '../../../lib/session/require-section';

/**
 * Administration (client "Setup" menu and "New > User / Department"):
 * company, exchange rates, users, departments, user roles and the audit log.
 */
export default async function AdminLayout({ children }: { readonly children: ReactNode }) {
  await requireAnyTab(ADMIN_TABS);
  return (
    <SectionFrame label="Administration" tabs={ADMIN_TABS}>
      {children}
    </SectionFrame>
  );
}
