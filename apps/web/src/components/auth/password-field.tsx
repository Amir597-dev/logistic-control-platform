'use client';

import { type Ref, useId, useState } from 'react';

import { EyeIcon, EyeOffIcon, LockIcon } from '../icons';
import styles from './auth.module.css';

interface PasswordFieldProps {
  readonly label: string;
  readonly name: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly autoComplete: 'current-password' | 'new-password';
  readonly placeholder: string;
  readonly error?: string | undefined;
  readonly hint?: string;
  readonly disabled?: boolean;
  readonly autoFocus?: boolean;
  readonly inputRef?: Ref<HTMLInputElement>;
}

/** Password input with lock icon and show/hide toggle, as in the login template. */
export function PasswordField({
  label,
  name,
  value,
  onChange,
  autoComplete,
  placeholder,
  error,
  hint,
  disabled = false,
  autoFocus = false,
  inputRef,
}: PasswordFieldProps) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const describedBy = [error ? `${id}-error` : '', hint ? `${id}-hint` : '']
    .filter(Boolean)
    .join(' ');

  return (
    <div className={styles.field}>
      <label className="form-label" htmlFor={id}>
        {label}
      </label>
      <div className={styles.inputGroup} data-invalid={error ? true : undefined}>
        <span className={styles.inputIcon}>
          <LockIcon size={24} />
        </span>
        <input
          ref={inputRef}
          id={id}
          name={name}
          type={visible ? 'text' : 'password'}
          className={styles.input}
          placeholder={placeholder}
          autoComplete={autoComplete}
          maxLength={128}
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          disabled={disabled}
          autoFocus={autoFocus}
        />
        <button
          type="button"
          className={styles.revealButton}
          onClick={() => {
            setVisible((current) => !current);
          }}
          aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          aria-pressed={visible}
          aria-controls={id}
          disabled={disabled}
        >
          {visible ? <EyeOffIcon size={24} /> : <EyeIcon size={24} />}
        </button>
      </div>
      {hint ? (
        <p id={`${id}-hint`} className={styles.fieldHint}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="field-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
