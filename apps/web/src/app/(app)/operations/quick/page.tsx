import { Suspense } from 'react';

import { requireSection } from '../../../../lib/session/require-section';
import { QuickPaymentScreen } from '../quick-payment-screen';

export const metadata = { title: 'Quick payment' };

export default async function QuickPaymentPage() {
  await requireSection({ module: 'operations', anyOf: ['operations.manage'] });
  return (
    <Suspense>
      <QuickPaymentScreen />
    </Suspense>
  );
}
