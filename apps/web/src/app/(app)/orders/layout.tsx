import type { ReactNode } from 'react';

import { ORDER_TABS } from '../../../components/records/section-tab-model';
import { requireAnyTab } from '../../../lib/session/require-section';

/**
 * Orders section (client "New > Order"). The module must be switched on and
 * the user must be able to read orders; the API checks again on every request.
 */
export default async function OrdersLayout({ children }: { readonly children: ReactNode }) {
  await requireAnyTab(ORDER_TABS);
  return children;
}
