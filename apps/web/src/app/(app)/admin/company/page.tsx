import { Suspense } from 'react';

import { requireSection } from '../../../../lib/session/require-section';
import { CompanyScreen } from './company-screen';

export const metadata = { title: 'Company' };

export default async function CompanyPage() {
  await requireSection({ module: 'master-data', anyOf: ['company.view'] });
  return (
    <Suspense>
      <CompanyScreen />
    </Suspense>
  );
}
