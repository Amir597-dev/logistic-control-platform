import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';

import { AppShell } from '../../components/shell/app-shell';
import { getServerSession } from '../../lib/api/server';
import { SessionProvider } from '../../lib/session/session-provider';

/**
 * Protected application area. Every route in the (app) group renders only
 * for a valid session confirmed by the API; users with a temporary password
 * are sent to change it first.
 */
export default async function ProtectedLayout({ children }: { readonly children: ReactNode }) {
  const session = await getServerSession();
  if (!session) redirect('/login');
  if (session.user.mustChangePassword) redirect('/change-password');

  return (
    <SessionProvider session={session}>
      <AppShell
        displayName={session.user.displayName}
        username={session.user.username}
        departmentName={session.user.department.name}
      >
        {children}
      </AppShell>
    </SessionProvider>
  );
}
