import type { ReactNode } from 'react';

import { FINANCE_TABS } from '../../../components/records/section-tab-model';
import { requireAnyTab } from '../../../lib/session/require-section';

/**
 * Finance section (Phase 7; client "Deposit" menu, customer and employee
 * expenses, invoicing and payments). The module must be switched on and the
 * user must open at least one tab; the API checks again on every request.
 */
export default async function FinanceLayout({ children }: { readonly children: ReactNode }) {
  await requireAnyTab(FINANCE_TABS);
  return children;
}
