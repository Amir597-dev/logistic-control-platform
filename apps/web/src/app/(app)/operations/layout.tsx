import type { ReactNode } from 'react';

import { OPERATION_TABS } from '../../../components/records/section-tab-model';
import { requireAnyTab } from '../../../lib/session/require-section';

/**
 * Operations section (client "Management > Operation"). The module must be
 * switched on and the user must be able to read operations; the API checks
 * again on every request.
 */
export default async function OperationsLayout({ children }: { readonly children: ReactNode }) {
  await requireAnyTab(OPERATION_TABS);
  return children;
}
