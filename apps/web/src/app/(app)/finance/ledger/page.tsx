import { Suspense } from 'react';

import { requireSection } from '../../../../lib/session/require-section';
import { LedgerScreen } from '../ledger-screen';

export const metadata = { title: 'Finance ledger' };

export default async function LedgerPage() {
  await requireSection({ module: 'finance', anyOf: ['finance.view'] });
  return (
    <Suspense>
      <LedgerScreen />
    </Suspense>
  );
}
