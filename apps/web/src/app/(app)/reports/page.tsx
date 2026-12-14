import { redirect } from 'next/navigation';

import { REPORT_TABS } from '../../../components/records/section-tab-model';
import { requireAnyTab } from '../../../lib/session/require-section';

/** Opens the first report page the user may see. */
export default async function ReportsIndex() {
  const { first } = await requireAnyTab(REPORT_TABS);
  redirect(first.href);
}
