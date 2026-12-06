import { Suspense } from 'react';

import { requireSection } from '../../../../lib/session/require-section';
import { EmployeesScreen } from './employees-screen';

export const metadata = { title: 'Employees' };

export default async function EmployeesPage() {
  await requireSection({ module: 'master-data', anyOf: ['employees.view'] });
  return (
    <Suspense>
      <EmployeesScreen />
    </Suspense>
  );
}
