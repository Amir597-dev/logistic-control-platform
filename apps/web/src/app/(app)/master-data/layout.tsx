import type { ReactNode } from 'react';

import { SectionFrame } from '../../../components/records/section-frame';
import { MASTER_DATA_TABS } from '../../../components/records/section-tab-model';
import { requireAnyTab } from '../../../lib/session/require-section';

/** Master data section (client "New" menu): customers, employees, agents, expense types. */
export default async function MasterDataLayout({ children }: { readonly children: ReactNode }) {
  await requireAnyTab(MASTER_DATA_TABS);
  return (
    <SectionFrame
      title="Master data"
      subtitle="Manage core reference records."
      tabs={MASTER_DATA_TABS}
    >
      {children}
    </SectionFrame>
  );
}
