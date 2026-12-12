import { Suspense } from 'react';

import { requireSection } from '../../../lib/session/require-section';
import { WaybillsScreen } from './waybills-screen';

export const metadata = { title: 'Waybills' };

export default async function WaybillsPage() {
  await requireSection({ module: 'waybills', anyOf: ['waybills.view'] });
  return (
    <Suspense>
      <WaybillsScreen />
    </Suspense>
  );
}
