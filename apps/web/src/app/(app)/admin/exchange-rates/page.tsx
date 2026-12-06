import { Suspense } from 'react';

import { requireSection } from '../../../../lib/session/require-section';
import { ExchangeRatesScreen } from './exchange-rates-screen';

export const metadata = { title: 'Exchange rates' };

export default async function ExchangeRatesPage() {
  await requireSection({ module: 'master-data', anyOf: ['exchange-rates.view'] });
  return (
    <Suspense>
      <ExchangeRatesScreen />
    </Suspense>
  );
}
