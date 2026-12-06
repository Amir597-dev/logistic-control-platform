import { Suspense } from 'react';

import { requireSection } from '../../../../lib/session/require-section';
import { AuditScreen } from './audit-screen';

export const metadata = { title: 'Audit log' };

export default async function AuditPage() {
  await requireSection({ anyOf: ['audit.view'] });
  return (
    <Suspense>
      <AuditScreen />
    </Suspense>
  );
}
