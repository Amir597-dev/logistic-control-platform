'use client';

import { useEffect, useId, useRef, useState } from 'react';

import { signOut } from '../../lib/session/sign-out';
import { ChevronDownIcon, LogOutIcon, UserIcon } from '../icons';
import styles from './shell.module.css';

interface UserMenuProps {
  readonly displayName: string;
  readonly username: string;
  readonly departmentName: string;
}

/**
 * Account menu opened from the user name in the header. Follows the
 * menu-button pattern: Enter/Space/click opens it, focus moves to the first
 * item, Escape or a click outside closes it and returns focus to the button.
 */
export function UserMenu({ displayName, username, departmentName }: UserMenuProps) {
  const menuId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const firstItemRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    if (!open) return undefined;
    firstItemRef.current?.focus();

    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const onSignOut = async () => {
    setSigningOut(true);
    setError(undefined);
    try {
      await signOut();
    } catch {
      setSigningOut(false);
      setError('Could not sign out. Check the connection and try again.');
    }
  };

  return (
    <div ref={containerRef} className={styles.userMenu}>
      <button
        ref={buttonRef}
        type="button"
        className={styles.userButton}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => {
          setOpen((current) => !current);
        }}
      >
        <UserIcon size={26} />
        <span className={styles.userText}>
          <span className={styles.userDepartment}>
            {departmentName}
            <ChevronDownIcon size={14} />
          </span>
          <span className={styles.userName}>{displayName}</span>
        </span>
        <ChevronDownIcon size={16} className={styles.userChevron} />
        <span className="visually-hidden">Open account menu</span>
      </button>

      {open ? (
        <div id={menuId} className={styles.menu} role="menu" aria-label="Account">
          <div className={styles.menuHeader} role="none">
            <p className={styles.menuName}>{displayName}</p>
            <p className={styles.menuMeta}>
              {username} · {departmentName}
            </p>
          </div>
          <button
            ref={firstItemRef}
            type="button"
            role="menuitem"
            className={styles.menuItem}
            onClick={() => void onSignOut()}
            disabled={signingOut}
          >
            <LogOutIcon size={20} />
            {signingOut ? 'Signing out…' : 'Sign out'}
          </button>
          {error ? (
            <p className={styles.menuError} role="alert">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
