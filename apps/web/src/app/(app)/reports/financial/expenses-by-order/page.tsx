import { Suspense } from 'react';

import { requireSection } from '../../../../../lib/session/require-section';
import { ExpensesByOrderScreen } from '../expenses-by-order-screen';

export const metadata = { title: 'Expenses by order' };

export default async function Page() {
  await requireSection({ module: 'reports', anyOf: ['reports.expenses-by-order'] });
  return (
    <Suspense>
      <ExpensesByOrderScreen />
    </Suspense>
  );
}
