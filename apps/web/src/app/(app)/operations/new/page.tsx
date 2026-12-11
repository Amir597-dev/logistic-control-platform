import { Suspense } from 'react';

import { requireSection } from '../../../../lib/session/require-section';
import { OperationFormScreen } from '../operation-form-screen';

export const metadata = { title: 'New operation' };

export default async function NewOperationPage() {
  await requireSection({ module: 'operations', anyOf: ['operations.manage'] });
  return (
    <Suspense>
      <OperationFormScreen />
    </Suspense>
  );
}
