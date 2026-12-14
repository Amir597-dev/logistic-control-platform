import { Suspense } from 'react';

import { requireSection } from '../../../../../lib/session/require-section';
import { OperationExpensesScreen } from '../operation-expenses-screen';

export const metadata = { title: 'Operation expense report' };

export default async function Page() {
  await requireSection({ module: 'reports', anyOf: ['reports.operation-expenses'] });
  return (
    <Suspense>
      <OperationExpensesScreen />
    </Suspense>
  );
}
