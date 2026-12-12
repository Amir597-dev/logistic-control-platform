'use client';

import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};

/**
 * False in the server-rendered HTML and during hydration, true once React
 * runs the component in the browser. Auth forms keep their submit button
 * disabled until then, so the browser can never submit the plain HTML form
 * itself (which would bypass the fetch handler).
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
