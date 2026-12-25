'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

import { AlertCircleIcon, CheckCircleSolidIcon, CloseIcon, InfoIcon } from '../icons';
import { EMPTY_TOAST_STATE, type Toast, toastStore } from './toast-store';
import styles from './toaster.module.css';

const TONES = {
  success: { title: 'Success', icon: CheckCircleSolidIcon, className: styles.success },
  error: { title: 'Failed', icon: AlertCircleIcon, className: styles.error },
  info: { title: 'Information', icon: InfoIcon, className: styles.info },
} as const;

/**
 * The element that holds the messages: the open modal dialog, if any, since
 * everything outside it is covered and cannot be clicked; otherwise the page.
 */
function useToastHost(active: boolean): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const locate = () => {
      const dialogs = document.querySelectorAll<HTMLElement>('dialog:modal');
      setHost(dialogs[dialogs.length - 1] ?? document.body);
    };
    locate();
    if (!active) return undefined;
    const observer = new MutationObserver(locate);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['open'],
    });
    return () => {
      observer.disconnect();
    };
  }, [active]);
  return host;
}

/** Shows the messages of `showToast` at the top right of the screen, above dialogs. */
export function Toaster() {
  const { toasts, paused } = useSyncExternalStore(
    toastStore.subscribe,
    toastStore.getState,
    () => EMPTY_TOAST_STATE,
  );
  const host = useToastHost(toasts.length > 0);

  // Moving the messages to another host drops the hover and focus that paused them.
  useEffect(() => {
    toastStore.resume();
  }, [host]);

  if (!host) return null;
  return createPortal(
    <ol
      className={styles.region}
      aria-label="Messages"
      aria-live="polite"
      onPointerMove={() => {
        toastStore.pause();
      }}
      onPointerLeave={() => {
        toastStore.resume();
      }}
      onFocus={() => {
        toastStore.pause();
      }}
      onBlur={() => {
        toastStore.resume();
      }}
    >
      {toasts.map((toast) => (
        <ToastCard key={toast.id} toast={toast} paused={paused} />
      ))}
    </ol>,
    host,
  );
}

function ToastCard({ toast, paused }: { readonly toast: Toast; readonly paused: boolean }) {
  const { title, icon: ToneIcon, className } = TONES[toast.tone];
  const [elapsed] = useState(() => toastStore.elapsed(toast));
  return (
    <li className={`${styles.toast} ${className}`}>
      <ToneIcon size={24} className={styles.icon} />
      <div className={styles.body} role={toast.tone === 'error' ? 'alert' : undefined}>
        <p className={styles.title}>{title}</p>
        <p className={styles.text}>{toast.text}</p>
      </div>
      <button
        type="button"
        className={styles.close}
        aria-label="Dismiss message"
        onClick={() => {
          toastStore.dismiss(toast.id);
        }}
      >
        <CloseIcon size={18} />
      </button>
      <span
        className={styles.time}
        aria-hidden="true"
        style={{
          animationDuration: `${String(toast.duration)}ms`,
          animationDelay: `-${String(elapsed)}ms`,
          animationPlayState: paused ? 'paused' : 'running',
        }}
      />
    </li>
  );
}
