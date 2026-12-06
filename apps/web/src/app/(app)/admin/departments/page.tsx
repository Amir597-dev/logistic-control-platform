import { Suspense } from 'react';

import { requireSection } from '../../../../lib/session/require-section';
import { DepartmentsScreen } from './departments-screen';

export const metadata = { title: 'Departments' };

export default async function DepartmentsPage() {
  await requireSection({ anyOf: ['departments.view'] });
  return (
    <Suspense>
      <DepartmentsScreen />
    </Suspense>
  );
}
