import { redirect } from 'next/navigation';

import { MASTER_DATA_TABS } from '../../../components/records/section-tab-model';
import { requireAnyTab } from '../../../lib/session/require-section';

/** Opens the first master-data page the user may see. */
export default async function MasterDataIndex() {
  const { first } = await requireAnyTab(MASTER_DATA_TABS);
  redirect(first.href);
}
