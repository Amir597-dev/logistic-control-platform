import { Suspense } from 'react';

import { requireSection } from '../../../../lib/session/require-section';
import { UsersScreen } from './users-screen';

export const metadata = { title: 'Users' };

export default async function UsersPage() {
  await requireSection({ anyOf: ['users.view'] });
  return (
    <Suspense>
      <UsersScreen />
    </Suspense>
  );
}
