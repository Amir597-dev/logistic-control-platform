'use client';

import { type ReactNode, useEffect, useRef, useState } from 'react';

interface ScrollAreaProps {
  readonly className?: string;
  /** Names the region for screen readers while it scrolls. */
  readonly label?: string;
  readonly children: ReactNode;
}

/**
 * A wrapper for wide tables (WCAG 2.1.1 Keyboard, axe
 * "scrollable-region-focusable", Phase 9 A-002). While its content is wider
 * or taller than the box it becomes a named, focusable region, so keyboard
 * users can scroll it with the arrow keys; otherwise it adds no tab stop.
 * The `scroll-area` class makes it the containing block of absolutely
 * positioned content such as visually hidden labels, which otherwise escaped
 * the scrolling box and widened the whole page on phones (Phase 9 defect D-004).
 */
export function ScrollArea({ className, label = 'Table', children }: ScrollAreaProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrollable, setScrollable] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => {
      setScrollable(
        element.scrollWidth > element.clientWidth + 1 ||
          element.scrollHeight > element.clientHeight + 1,
      );
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    for (const child of Array.from(element.children)) observer.observe(child);
    return () => {
      observer.disconnect();
    };
  }, []);

  return (
    <div
      ref={ref}
      className={className ? `scroll-area ${className}` : 'scroll-area'}
      {...(scrollable ? { tabIndex: 0, role: 'region', 'aria-label': `${label} (scrolls)` } : {})}
    >
      {children}
    </div>
  );
}
