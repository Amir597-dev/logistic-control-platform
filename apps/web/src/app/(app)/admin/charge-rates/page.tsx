import { Suspense } from 'react';

import { requireSection } from '../../../../lib/session/require-section';
import { ChargeRatesScreen } from './charge-rates-screen';

export const metadata = { title: 'Charge rates' };

export default async function ChargeRatesPage() {
  await requireSection({ module: 'master-data', anyOf: ['charge-rates.view'] });
  return (
    <Suspense>
      <ChargeRatesScreen />
    </Suspense>
  );
}
