import { Suspense } from 'react';

import { requireSection } from '../../../../lib/session/require-section';
import { GeneratedReportsScreen } from './generated-screen';

export const metadata = { title: 'Generated reports' };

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
      <GeneratedReportsScreen />
    </Suspense>
  );
}
