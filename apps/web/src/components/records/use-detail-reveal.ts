'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { prefersReducedMotion } from './motion';

/** How long the page keeps following a detail that is still loading. */
const FOLLOW_MS = 10_000;

/** Input that means the user has taken over scrolling. */
const USER_INPUT = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

/**
 * Whether a detail can already be read where it is: all of it is visible, or
 * it starts in the upper half of the visible area (`top` to `bottom`), as when
 * it is shown beside the list.
 */
export function isDetailInView(
  detail: { readonly top: number; readonly bottom: number },
  view: { readonly top: number; readonly bottom: number },
): boolean {
  if (detail.top < view.top) return false;
  return detail.bottom <= view.bottom || detail.top <= (view.top + view.bottom) / 2;
}

/**
 * Moves the page to the detail of the row the user clicked, which opens under
 * the list and would otherwise stay below the screen. Put `ref` on an element
 * around the detail and call `reveal(id)` when a row is chosen; choosing the
 * selected row again also moves to it. Opening an address that already has a
 * selection does not move the page. While the detail loads and grows the page
 * follows it, until the user scrolls, clicks or types.
 */
export function useDetailReveal(selectedId: string | null) {
  const ref = useRef<HTMLDivElement>(null);
  const [request, setRequest] = useState<{ readonly id: string } | null>(null);

  useEffect(() => {
    const element = ref.current;
    // The selection is in the address, which changes shortly after the click.
    if (!element || request === null || request.id !== selectedId) return undefined;

    let moving = false;
    const show = () => {
      const top = Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
      const view = { top: Number.isNaN(top) ? 0 : top, bottom: window.innerHeight };
      if (!moving && isDetailInView(element.getBoundingClientRect(), view)) return;
      moving = true;
      element.scrollIntoView({
        block: 'start',
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
    };
    // Reports the current size at once, then again whenever loaded content changes it.
    const observer = new ResizeObserver(show);
    observer.observe(element);

    const stop = () => {
      observer.disconnect();
      clearTimeout(timer);
      for (const type of USER_INPUT) window.removeEventListener(type, stop);
    };
    const timer = setTimeout(stop, FOLLOW_MS);
    for (const type of USER_INPUT) window.addEventListener(type, stop, { passive: true });
    return stop;
  }, [request, selectedId]);

  const reveal = useCallback((id: string) => {
    setRequest({ id });
  }, []);

  return { ref, reveal };
}
