'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { rowButtonId } from './data-table';
import { SECTION_ADD_BUTTON_ID } from './section-frame';
import { useParamWriter } from './url-state';

/** Query parameter that holds the open form: `new` or the id of the record. */
export const FORM_PARAM = 'form';

export type FormTarget = { readonly kind: 'new' } | { readonly kind: 'edit'; readonly id: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `new`, a record id, or nothing (anything else is ignored). */
export function parseFormTarget(value: string | null): FormTarget | null {
  if (value === 'new') return { kind: 'new' };
  if (value !== null && UUID.test(value)) return { kind: 'edit', id: value.toLowerCase() };
  return null;
}

function targetKey(target: FormTarget | null): string | null {
  if (!target) return null;
  return target.kind === 'new' ? 'new' : target.id;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export interface InlineFormOptions {
  /** Whether the open form has unsaved changes (read at the time of the action). */
  readonly isDirty: () => boolean;
  /** Element id of the form's title: scrolled into view and focused when the form opens. */
  readonly titleId: string;
  /** Row id prefix of the list (see DataTable), to return focus to the row on close. */
  readonly rowIdPrefix: string;
  /** The button that opens a new record; focus returns to it. Defaults to the section's Add button. */
  readonly addButtonId?: string;
}

/**
 * The entry form above a list (the client's "form above the table" flow),
 * opened by the Add button or by a row and kept in the URL so a reload keeps
 * it open. Switching to another record or closing the form asks before
 * discarding unsaved changes; leaving the page with unsaved changes asks the
 * browser to confirm. Opening scrolls to the form and focuses its title;
 * closing returns focus to the row (or to the Add button).
 */
export function useInlineForm(options: InlineFormOptions) {
  const params = useSearchParams();
  const write = useParamWriter();
  const target = useMemo(() => parseFormTarget(params.get(FORM_PARAM)), [params]);
  const key = targetKey(target);
  const [pendingDiscard, setPendingDiscard] = useState<(() => void) | null>(null);
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  const guard = useCallback((action: () => void) => {
    if (optionsRef.current.isDirty()) setPendingDiscard(() => action);
    else action();
  }, []);

  const writeTarget = useCallback(
    (next: FormTarget | null) => {
      write({ [FORM_PARAM]: next === null ? null : next.kind === 'new' ? 'new' : next.id });
    },
    [write],
  );

  // Scroll to the form when it opens or switches record; focus its title.
  useEffect(() => {
    if (key === null) return undefined;
    const frame = requestAnimationFrame(() => {
      const title = document.getElementById(optionsRef.current.titleId);
      title?.scrollIntoView({
        block: 'start',
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
      title?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [key]);

  // Return focus where the user came from when the form closes.
  const previousKey = useRef(key);
  useEffect(() => {
    const previous = previousKey.current;
    previousKey.current = key;
    if (previous === null || key !== null) return;
    const rowButton =
      previous === 'new'
        ? null
        : document.getElementById(rowButtonId(optionsRef.current.rowIdPrefix, previous));
    const destination =
      rowButton ?? document.getElementById(optionsRef.current.addButtonId ?? SECTION_ADD_BUTTON_ID);
    destination?.focus({ preventScroll: true });
    destination?.scrollIntoView({ block: 'nearest' });
  }, [key]);

  // Unsaved changes survive an accidental reload or tab close only with the browser's confirmation.
  useEffect(() => {
    if (key === null) return undefined;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (optionsRef.current.isDirty()) event.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [key]);

  const open = useCallback(
    (next: FormTarget) => {
      if (targetKey(next) === key) {
        document.getElementById(optionsRef.current.titleId)?.focus();
        return;
      }
      guard(() => {
        writeTarget(next);
      });
    },
    [key, guard, writeTarget],
  );
  const close = useCallback(() => {
    guard(() => {
      writeTarget(null);
    });
  }, [guard, writeTarget]);
  const closeNow = useCallback(() => {
    writeTarget(null);
  }, [writeTarget]);

  return {
    target,
    /** Opens the form for a new record or another record, asking first if changes would be lost. */
    open,
    /** Closes the form, asking first if changes would be lost. */
    close,
    /** Closes without asking (after a successful save). */
    closeNow,
    /** Runs an action that would discard the form's changes, asking first. */
    guard,
    /** Props for the "Discard unsaved changes?" ConfirmDialog. */
    discardDialog: {
      open: pendingDiscard !== null,
      onConfirm: () => {
        const action = pendingDiscard;
        setPendingDiscard(null);
        action?.();
      },
      onCancel: () => {
        setPendingDiscard(null);
      },
    },
  };
}
