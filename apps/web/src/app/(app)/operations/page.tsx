import { Suspense } from 'react';

import { requireSection } from '../../../lib/session/require-section';
import { OperationsScreen } from './operations-screen';

export const metadata = { title: 'Operations' };

export default async function OperationsPage() {
  await requireSection({ module: 'operations', anyOf: ['operations.view'] });
  return (
    <Suspense>
      <OperationsScreen />
    </Suspense>
  );
}
