import type { ReactNode } from 'react';

import { WAYBILL_TABS } from '../../../components/records/section-tab-model';
import { requireAnyTab } from '../../../lib/session/require-section';

/**
 * Waybills section (client "Management > Waybill"; Phase 6). The module must
 * be switched on and the user must be able to read waybills; the API checks
 * again on every request.
 */
export default async function WaybillsLayout({ children }: { readonly children: ReactNode }) {
  await requireAnyTab(WAYBILL_TABS);
  return children;
}
