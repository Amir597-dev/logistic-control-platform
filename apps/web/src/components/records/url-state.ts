'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useCallback } from 'react';

/** `null` removes the parameter. */
export type ParamChanges = Readonly<Record<string, string | null>>;

/** Applies changes to a query string, keeping every parameter that is not mentioned. */
export function applyParamChanges(current: string, changes: ParamChanges): string {
  const params = new URLSearchParams(current);
  for (const [name, value] of Object.entries(changes)) {
    if (value === null || value === '') params.delete(name);
    else params.set(name, value);
  }
  return params.toString();
}

/**
 * Updates query parameters of the current page without adding history
 * entries or scrolling. Reads the address at call time, so two updates in a
 * row (closing a form, then changing the page) do not overwrite each other.
 */
export function useParamWriter() {
  const router = useRouter();
  const pathname = usePathname();
  return useCallback(
    (changes: ParamChanges) => {
      const text = applyParamChanges(window.location.search, changes);
      router.replace(text ? `${pathname}?${text}` : pathname, { scroll: false });
    },
    [router, pathname],
  );
}
