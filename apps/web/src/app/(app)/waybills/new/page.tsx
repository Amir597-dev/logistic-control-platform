import { Suspense } from 'react';

import { requireSection } from '../../../../lib/session/require-section';
import { WaybillFormScreen } from '../waybill-form-screen';

export const metadata = { title: 'New waybill' };

export default async function NewWaybillPage() {
  await requireSection({ module: 'waybills', anyOf: ['waybills.manage'] });
  return (
    <Suspense>
      <WaybillFormScreen />
    </Suspense>
  );
}
