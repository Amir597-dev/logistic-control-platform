'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Text of a search box whose applied value lives in the address. The text is
 * applied after a short pause in typing. The address follows a moment later,
 * when the user may already have typed more, so a value this box sent itself
 * never replaces the text; only outside changes do (back button, cleared
 * address).
 */
export function useSearchText(
  value: string,
  onApply: ((value: string) => void) | undefined,
  delayMs: number,
): [string, (text: string) => void] {
  const [text, setText] = useState(value);
  /** Values applied here that the address has not shown yet, oldest first. */
  const sent = useRef<string[]>([]);
  const latestApply = useRef(onApply);
  useEffect(() => {
    latestApply.current = onApply;
  }, [onApply]);

  useEffect(() => {
    const index = sent.current.lastIndexOf(value);
    if (index >= 0) {
      // Our own value arriving. Earlier ones were overtaken and will not come.
      sent.current = sent.current.slice(index + 1);
      return;
    }
    sent.current = [];
    setText(value);
  }, [value]);

  useEffect(() => {
    const next = text.trim();
    if (next === value) return undefined;
    const timer = setTimeout(() => {
      sent.current.push(next);
      latestApply.current?.(next);
    }, delayMs);
    return () => {
      clearTimeout(timer);
    };
  }, [text, value, delayMs]);

  return [text, setText];
}
