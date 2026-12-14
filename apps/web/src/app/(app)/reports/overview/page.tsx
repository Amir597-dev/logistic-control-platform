import { Suspense } from 'react';

import { requireSection } from '../../../../lib/session/require-section';
import { OverviewScreen } from './overview-screen';

export const metadata = { title: 'Reports overview' };

export default async function Page() {
  await requireSection({
    module: 'reports',
    anyOf: [
      'reports.order-dashboard',
      'reports.customer-transactions',
      'reports.employee-transactions',
      'reports.operation-expenses',
      'reports.expenses-by-order',
      'reports.customer-operation',
    ],
  });
  return (
    <Suspense>
      <OverviewScreen />
    </Suspense>
  );
}
