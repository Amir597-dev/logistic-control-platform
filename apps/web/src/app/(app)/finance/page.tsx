import { redirect } from 'next/navigation';

import { FINANCE_TABS } from '../../../components/records/section-tab-model';
import { requireAnyTab } from '../../../lib/session/require-section';

/** Opens the first finance page the user may see. */
export default async function FinanceIndex() {
  const { first } = await requireAnyTab(FINANCE_TABS);
  redirect(first.href);
}
