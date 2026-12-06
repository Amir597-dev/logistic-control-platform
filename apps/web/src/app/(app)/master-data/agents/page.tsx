import { Suspense } from 'react';

import { requireSection } from '../../../../lib/session/require-section';
import { AgentsScreen } from './agents-screen';

export const metadata = { title: 'Agents' };

export default async function AgentsPage() {
  await requireSection({ module: 'master-data', anyOf: ['agents.view'] });
  return (
    <Suspense>
      <AgentsScreen />
    </Suspense>
  );
}
