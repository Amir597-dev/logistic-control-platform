'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode, useEffect, useState } from 'react';

import { Toaster } from '../components/toast/toaster';
import { onUnauthenticated, setCsrfToken } from '../lib/api/client';
import { ApiError } from '../lib/api/errors';

/**
 * Client-side providers. TanStack Query owns server state (spec section 8.2):
 * reads are retried only for network and server failures; mutations are never
 * retried automatically. When the API reports an ended session, cached
 * protected data is discarded and the user returns to the login page.
 */
export function Providers({ children }: { readonly children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            retry: (failureCount, error) =>
              error instanceof ApiError &&
              (error.status === 0 || error.status >= 500) &&
              failureCount < 2,
          },
          mutations: { retry: false },
        },
      }),
  );

  useEffect(
    () =>
      onUnauthenticated(() => {
        queryClient.clear();
        setCsrfToken(undefined);
        // A full page load (not router.push) on purpose: no protected data or
        // client state may survive the end of a session.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign('/login?reason=session-expired');
      }),
    [queryClient],
  );

  return (
    <QueryClientProvider client={queryClient}>
      {children}
      <Toaster />
    </QueryClientProvider>
  );
}
