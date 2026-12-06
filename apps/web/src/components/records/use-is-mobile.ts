'use client';

import { useSyncExternalStore } from 'react';

/** Same breakpoint as the mobile layout in globals.css. */
export const MOBILE_QUERY = '(max-width: 767px)';

function subscribe(onChange: () => void) {
  const query = window.matchMedia(MOBILE_QUERY);
  query.addEventListener('change', onChange);
  return () => {
    query.removeEventListener('change', onChange);
  };
}

/**
 * True on phone-sized screens, where lists show cards with "Load more"
 * instead of a paged table. The server renders the desktop layout; the
 * client switches after hydration.
 */
export function useIsMobile(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(MOBILE_QUERY).matches,
    () => false,
  );
}
