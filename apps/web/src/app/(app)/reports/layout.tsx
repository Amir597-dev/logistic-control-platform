import type { ReactNode } from 'react';

import { REPORT_TABS } from '../../../components/records/section-tab-model';
import { requireAnyTab } from '../../../lib/session/require-section';

/**
 * Reports & Dashboards (Phase 8; client "Report" menu). The module must be
 * switched on and the user must hold at least one report code; every report
 * page checks its own code and the API checks again on every request.
 */
export default async function ReportsLayout({ children }: { readonly children: ReactNode }) {
  await requireAnyTab(REPORT_TABS);
  return children;
}
