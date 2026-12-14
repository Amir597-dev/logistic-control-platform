import { Suspense } from 'react';

import { requireSection } from '../../../../../lib/session/require-section';
import { CustomerTransactionsScreen } from '../transactions-screen';

export const metadata = { title: 'Customer transaction report' };

export default async function Page() {
  await requireSection({ module: 'reports', anyOf: ['reports.customer-transactions'] });
  return (
    <Suspense>
      <CustomerTransactionsScreen />
    </Suspense>
  );
}
