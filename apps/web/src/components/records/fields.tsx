'use client';

import type { ReactNode } from 'react';
import type { FieldValues, Path, UseFormReturn } from 'react-hook-form';

import styles from './records.module.css';

interface FieldFrameProps {
  readonly id: string;
  readonly label: string;
  readonly required?: boolean;
  readonly hint?: string;
  readonly error?: string;
  readonly wide?: boolean;
  readonly children: ReactNode;
}

/** Label, control, hint and error message, wired together for assistive technology. */
export function FieldFrame({ id, label, required, hint, error, wide, children }: FieldFrameProps) {
  return (
    <div
      className={[styles.field, wide ? styles.fieldWide : '', error ? styles.fieldInvalid : '']
        .filter(Boolean)
        .join(' ')}
    >
      <label className="form-label" htmlFor={id}>
        {label}
        {required ? (
          <span className={styles.required} aria-hidden="true">
            *
          </span>
        ) : null}
      </label>
      {children}
      {hint && !error ? (
        <p id={`${id}-hint`} className={styles.hint}>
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

interface BoundFieldProps<T extends FieldValues> {
  readonly form: UseFormReturn<T, unknown, unknown>;
  readonly name: Path<T>;
  readonly label: string;
  readonly required?: boolean;
  readonly hint?: string;
  readonly wide?: boolean;
  readonly disabled?: boolean;
}

function describedBy(id: string, error: string | undefined, hint: string | undefined) {
  if (error) return `${id}-error`;
  return hint ? `${id}-hint` : undefined;
}

function errorOf<T extends FieldValues>(form: UseFormReturn<T, unknown, unknown>, name: Path<T>) {
  const parts = name.split('.');
  let node: unknown = form.formState.errors;
  for (const part of parts) {
    node = (node as Record<string, unknown> | undefined)?.[part];
  }
  const message = (node as { message?: unknown } | undefined)?.message;
  return typeof message === 'string' ? message : undefined;
}

export function TextField<T extends FieldValues>(
  props: BoundFieldProps<T> & {
    readonly type?: 'text' | 'email' | 'tel' | 'date' | 'password';
    readonly inputMode?: 'text' | 'decimal' | 'numeric' | 'tel' | 'email';
    readonly autoComplete?: string;
    readonly maxLength?: number;
    readonly placeholder?: string;
  },
) {
  const { form, name, label, required, hint, wide, disabled } = props;
  const id = `field-${name}`;
  const error = errorOf(form, name);
  return (
    <FieldFrame id={id} label={label} required={required} hint={hint} error={error} wide={wide}>
      <input
        id={id}
        className="form-control"
        type={props.type ?? 'text'}
        inputMode={props.inputMode}
        autoComplete={props.autoComplete ?? 'off'}
        maxLength={props.maxLength}
        placeholder={props.placeholder}
        aria-invalid={error ? true : undefined}
        aria-required={required ? true : undefined}
        aria-describedby={describedBy(id, error, hint)}
        disabled={disabled}
        {...form.register(name)}
      />
    </FieldFrame>
  );
}

export function TextAreaField<T extends FieldValues>(
  props: BoundFieldProps<T> & { readonly maxLength?: number; readonly rows?: number },
) {
  const { form, name, label, required, hint, wide, disabled } = props;
  const id = `field-${name}`;
  const error = errorOf(form, name);
  return (
    <FieldFrame id={id} label={label} required={required} hint={hint} error={error} wide={wide}>
      <textarea
        id={id}
        className="form-control"
        rows={props.rows ?? 3}
        maxLength={props.maxLength}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, hint)}
        disabled={disabled}
        {...form.register(name)}
      />
    </FieldFrame>
  );
}

export function SelectField<T extends FieldValues>(
  props: BoundFieldProps<T> & {
    readonly options: readonly { readonly value: string; readonly label: string }[];
    readonly placeholder?: string;
  },
) {
  const { form, name, label, required, hint, wide, disabled } = props;
  const id = `field-${name}`;
  const error = errorOf(form, name);
  return (
    <FieldFrame id={id} label={label} required={required} hint={hint} error={error} wide={wide}>
      <select
        id={id}
        className="form-control"
        aria-invalid={error ? true : undefined}
        aria-required={required ? true : undefined}
        aria-describedby={describedBy(id, error, hint)}
        disabled={disabled}
        {...form.register(name)}
      >
        {props.placeholder !== undefined ? <option value="">{props.placeholder}</option> : null}
        {props.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </FieldFrame>
  );
}

export function CheckboxField<T extends FieldValues>(props: BoundFieldProps<T>) {
  const { form, name, label, disabled } = props;
  const id = `field-${name}`;
  return (
    <div className={styles.field}>
      <span className="form-label" aria-hidden="true">
        &nbsp;
      </span>
      <label className={styles.checkboxRow} htmlFor={id}>
        <input id={id} type="checkbox" disabled={disabled} {...form.register(name)} />
        {label}
      </label>
    </div>
  );
}
