import { Suspense } from 'react';

import { requireSection } from '../../../../../lib/session/require-section';
import { EmployeeTransactionsScreen } from '../transactions-screen';

export const metadata = { title: 'Employee transaction report' };

export default async function Page() {
  await requireSection({ module: 'reports', anyOf: ['reports.employee-transactions'] });
  return (
    <Suspense>
      <EmployeeTransactionsScreen />
    </Suspense>
  );
}
