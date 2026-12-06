import { Suspense } from 'react';

import { requireSection } from '../../../../lib/session/require-section';
import { CustomersScreen } from './customers-screen';

export const metadata = { title: 'Customers' };

export default async function CustomersPage() {
  await requireSection({ module: 'master-data', anyOf: ['customers.view'] });
  return (
    <Suspense>
      <CustomersScreen />
    </Suspense>
  );
}
