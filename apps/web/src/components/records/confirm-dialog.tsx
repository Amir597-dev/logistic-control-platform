'use client';

import { useEffect, useId, useRef } from 'react';

import styles from './records.module.css';

interface ConfirmDialogProps {
  readonly open: boolean;
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly danger?: boolean;
  readonly busy?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

/**
 * Modal confirmation built on the native <dialog> element, which traps focus,
 * closes on Escape and returns focus to the opener.
 */
export function ConfirmDialog(props: ConfirmDialogProps) {
  const { open, onCancel } = props;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const messageId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby={titleId}
      aria-describedby={messageId}
      onCancel={(event) => {
        event.preventDefault();
        if (!props.busy) onCancel();
      }}
    >
      <div className={styles.dialogBody}>
        <h2 id={titleId} className={styles.dialogTitle}>
          {props.title}
        </h2>
        <p id={messageId} className="helper-text">
          {props.message}
        </p>
      </div>
      <div className={styles.dialogActions}>
        <button
          type="button"
          className={`button ${styles.buttonQuiet}`}
          onClick={onCancel}
          disabled={props.busy}
        >
          Cancel
        </button>
        <button
          type="button"
          className={`button ${props.danger ? styles.buttonDanger : 'button-primary'}`}
          onClick={props.onConfirm}
          disabled={props.busy}
          aria-busy={props.busy}
          autoFocus
        >
          {props.busy ? 'Working…' : props.confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
