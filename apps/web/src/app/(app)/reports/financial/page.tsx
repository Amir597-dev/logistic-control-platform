import { Suspense } from 'react';

import { requireSection } from '../../../../lib/session/require-section';
import { FinancialReportsScreen } from './financial-screen';

export const metadata = { title: 'Financial reports' };

export default async function Page() {
  await requireSection({
    module: 'reports',
    anyOf: [
      'reports.customer-transactions',
      'reports.employee-transactions',
      'reports.operation-expenses',
      'reports.expenses-by-order',
      'reports.customer-operation',
    ],
  });
  return (
    <Suspense>
      <FinancialReportsScreen />
    </Suspense>
  );
}
