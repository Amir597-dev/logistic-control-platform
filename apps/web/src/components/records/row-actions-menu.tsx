'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { MoreIcon } from '../icons';
import styles from './records.module.css';

export interface RowAction {
  readonly label: string;
  readonly onSelect: () => void;
  readonly danger?: boolean;
}

interface Position {
  readonly top: number;
  readonly left: number;
}

const MENU_WIDTH = 180;
const GAP = 4;

/**
 * The ⋯ menu of a list row. Menu-button pattern: focus moves into the menu,
 * arrow keys move between items, Escape closes it and returns focus to the
 * button; Tab, a click outside, scrolling or resizing close it. The menu is
 * rendered at the end of the document with fixed positioning so a table that
 * scrolls sideways cannot clip it.
 */
export function RowActionsMenu({
  label,
  actions,
}: {
  /** What the row is, for the button's accessible name: "Actions for CUS-00001 Selam". */
  readonly label: string;
  readonly actions: readonly RowAction[];
}) {
  const menuId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<Position | null>(null);
  const open = position !== null;

  const close = useCallback((returnFocus: boolean) => {
    setPosition(null);
    if (returnFocus) buttonRef.current?.focus();
  }, []);

  const toggle = () => {
    if (open) {
      close(false);
      return;
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPosition({
      top: rect.bottom + GAP,
      left: Math.max(8, Math.min(rect.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8)),
    });
  };

  // Open upwards when there is not enough room below.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!menu || !rect || !position) return;
    const height = menu.offsetHeight;
    if (position.top + height > window.innerHeight - 8 && rect.top - height - GAP > 8) {
      setPosition({ top: rect.top - height - GAP, left: position.left });
    }
  }, [position]);

  useEffect(() => {
    if (!open) return undefined;
    const items = () => [
      ...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []),
    ];
    items()[0]?.focus();

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target)) {
        close(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close(true);
        return;
      }
      if (event.key === 'Tab') {
        close(false);
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const all = items();
      const index = all.indexOf(document.activeElement as HTMLButtonElement);
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      all[(index + step + all.length) % all.length]?.focus();
    };
    const onViewportChange = () => {
      close(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('resize', onViewportChange);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onViewportChange, true);
      window.removeEventListener('resize', onViewportChange);
    };
  }, [open, close]);

  if (actions.length === 0) return null;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={styles.rowMenuButton}
        aria-label={`Actions for ${label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={toggle}
      >
        <MoreIcon size={22} />
      </button>
      {position
        ? createPortal(
            <div
              ref={menuRef}
              id={menuId}
              role="menu"
              aria-label={`Actions for ${label}`}
              className={styles.rowMenu}
              style={{ top: position.top, left: position.left, width: MENU_WIDTH }}
            >
              {actions.map((action) => (
                <button
                  key={action.label}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  className={`${styles.rowMenuItem}${action.danger ? ` ${styles.rowMenuItemDanger}` : ''}`}
                  onClick={() => {
                    close(true);
                    action.onSelect();
                  }}
                >
                  {action.label}
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
