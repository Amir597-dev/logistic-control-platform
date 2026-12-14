import { Suspense } from 'react';

import { requireSection } from '../../../../lib/session/require-section';
import { InvoicesScreen } from '../invoices-screen';

export const metadata = { title: 'Internal invoices' };

export default async function InvoicesPage() {
  await requireSection({ module: 'finance', anyOf: ['invoices.view'] });
  return (
    <Suspense>
      <InvoicesScreen />
    </Suspense>
  );
}
