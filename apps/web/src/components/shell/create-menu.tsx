'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';

import { useSession } from '../../lib/session/session-provider';
import { ChevronDownIcon } from '../icons';
import { createItemsFor } from './navigation-items';
import styles from './shell.module.css';

/**
 * Header "Create" menu (client "New" menu). Lists only the records the user
 * may create; each entry opens the screen whose form creates that record.
 * Menu-button pattern: focus moves to the first item, arrow keys move between
 * items, Escape or a click outside closes it.
 */
export function CreateMenu() {
  const session = useSession();
  const items = createItemsFor(session);
  const menuId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    const links = () => [
      ...(containerRef.current?.querySelectorAll<HTMLAnchorElement>('[role="menuitem"]') ?? []),
    ];
    links()[0]?.focus();

    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const all = links();
      const index = all.indexOf(document.activeElement as HTMLAnchorElement);
      if (index === -1) return;
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      all[(index + step + all.length) % all.length]?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (items.length === 0) {
    return (
      <button
        type="button"
        className={styles.createButton}
        aria-disabled="true"
        title="You cannot create records with your current permissions"
      >
        Create
        <ChevronDownIcon size={16} />
      </button>
    );
  }

  return (
    <div ref={containerRef} className={styles.createMenu}>
      <button
        ref={buttonRef}
        type="button"
        className={styles.createButton}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => {
          setOpen((current) => !current);
        }}
      >
        Create
        <ChevronDownIcon size={16} />
      </button>
      {open ? (
        <div id={menuId} className={styles.menu} role="menu" aria-label="Create">
          {items.map((item) => (
            <Link
              key={item.label}
              href={item.href}
              role="menuitem"
              className={`${styles.menuItem} ${styles.menuLink}`}
              onClick={() => {
                setOpen(false);
              }}
            >
              New {item.label.toLowerCase()}
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}
