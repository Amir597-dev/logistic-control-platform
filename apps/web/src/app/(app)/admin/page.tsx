import { redirect } from 'next/navigation';

import { ADMIN_TABS } from '../../../components/records/section-tab-model';
import { requireAnyTab } from '../../../lib/session/require-section';

/** Opens the first administration page the user may see. */
export default async function AdminIndex() {
  const { first } = await requireAnyTab(ADMIN_TABS);
  redirect(first.href);
}
