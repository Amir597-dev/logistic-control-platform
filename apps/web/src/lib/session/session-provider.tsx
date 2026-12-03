'use client';

import type { AuthSession, PermissionCode } from '@lcs/contracts';
import { createContext, type ReactNode, useContext, useEffect } from 'react';

import { setCsrfToken } from '../api/client';

const SessionContext = createContext<AuthSession | null>(null);

/**
 * Makes the server-resolved session available to client components and hands
 * the CSRF token to the API client. Permissions here only decide what the UI
 * shows; the API enforces them independently.
 */
export function SessionProvider({
  session,
  children,
}: {
  readonly session: AuthSession;
  readonly children: ReactNode;
}) {
  useEffect(() => {
    setCsrfToken(session.csrfToken);
  }, [session.csrfToken]);

  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

export function useSession(): AuthSession {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession must be used inside the protected application layout');
  return session;
}

export function useHasPermission(code: PermissionCode): boolean {
  return useSession().permissions.includes(code);
}
