import { Suspense } from 'react';

import { requireSection } from '../../../../lib/session/require-section';
import { RateHistoryScreen } from '../rate-history-screen';

export const metadata = { title: 'Exchange rate history' };

export default async function RateHistoryPage() {
  await requireSection({ module: 'finance', anyOf: ['exchange-rates.view'] });
  return (
    <Suspense>
      <RateHistoryScreen />
    </Suspense>
  );
}
