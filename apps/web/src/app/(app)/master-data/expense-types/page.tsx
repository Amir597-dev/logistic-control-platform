import { Suspense } from 'react';

import { requireSection } from '../../../../lib/session/require-section';
import { ExpenseTypesScreen } from './expense-types-screen';

export const metadata = { title: 'Expense types' };

export default async function ExpenseTypesPage() {
  await requireSection({ module: 'master-data', anyOf: ['expense-types.view'] });
  return (
    <Suspense>
      <ExpenseTypesScreen />
    </Suspense>
  );
}
