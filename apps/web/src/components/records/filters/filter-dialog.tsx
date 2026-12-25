'use client';

import { type SyntheticEvent, useEffect, useId, useRef, useState } from 'react';

import { CloseIcon } from '../../icons';
import styles from '../records.module.css';
import {
  clearedFilters,
  type FilterField,
  filterErrors,
  type FilterValues,
  hasSelection,
  joinList,
  splitList,
} from './filter-model';

interface FilterDialogProps {
  readonly open: boolean;
  /** e.g. "Filter users". */
  readonly title: string;
  readonly fields: readonly FilterField[];
  /** The applied values; the panel edits a copy until "Apply filters". */
  readonly values: FilterValues;
  readonly onApply: (values: FilterValues) => void;
  readonly onClose: () => void;
}

/**
 * The Filters panel: a modal dialog on wider screens, full screen on phones.
 * Choices are a draft until "Apply filters"; "Clear" returns the draft to
 * the defaults and shows only when it differs from them; closing discards it. Built on <dialog>, which keeps focus inside and closes
 * on Escape.
 */
export function FilterDialog(props: FilterDialogProps) {
  const { open, fields, values, onClose } = props;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const applyRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [draft, setDraft] = useState<FilterValues>(values);
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  // Read only when the panel opens: later changes must not overwrite the draft.
  const appliedRef = useRef(values);
  useEffect(() => {
    appliedRef.current = values;
  }, [values]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      // Start from what is applied now.
      setDraft(appliedRef.current);
      setErrors({});
      dialog.showModal();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const set = (name: string, value: string) => {
    setDraft((current) => ({ ...current, [name]: value }));
    setErrors((current) =>
      name in current
        ? Object.fromEntries(Object.entries(current).filter(([key]) => key !== name))
        : current,
    );
  };

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const found = filterErrors(fields, draft);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    props.onApply(draft);
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      className={styles.filterDialog}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        // A click on the backdrop (outside the panel) closes it.
        if (event.target === dialogRef.current) onClose();
      }}
    >
      <form noValidate className={styles.filterForm} onSubmit={submit}>
        <div className={styles.filterHeader}>
          <h2 id={titleId} className={styles.dialogTitle}>
            {props.title}
          </h2>
          <button
            type="button"
            className={styles.closeButton}
            aria-label="Close filters"
            onClick={onClose}
          >
            <CloseIcon size={20} />
          </button>
        </div>
        <div className={styles.filterBody}>
          {fields.map((field) => (
            <FilterFieldControl
              key={field.name}
              field={field}
              value={draft[field.name] ?? ''}
              error={errors[field.name]}
              onChange={(value) => {
                set(field.name, value);
              }}
            />
          ))}
        </div>
        <div className={styles.filterFooter}>
          {hasSelection(fields, draft) ? (
            <button
              type="button"
              className={`button ${styles.buttonQuiet}`}
              onClick={() => {
                setDraft(clearedFilters(fields));
                setErrors({});
                // This button disappears; keep keyboard focus in the footer.
                applyRef.current?.focus();
              }}
            >
              Clear
            </button>
          ) : null}
          <button ref={applyRef} type="submit" className="button button-primary">
            Apply filters
          </button>
        </div>
      </form>
    </dialog>
  );
}

function FilterFieldControl({
  field,
  value,
  error,
  onChange,
}: {
  readonly field: FilterField;
  readonly value: string;
  readonly error: string | undefined;
  readonly onChange: (value: string) => void;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;

  if (field.kind === 'choice' || field.kind === 'multi') {
    const selected = field.kind === 'multi' ? splitList(value) : [value];
    return (
      <fieldset className={styles.filterGroup} aria-describedby={field.hint ? hintId : undefined}>
        <legend className={styles.filterLegend}>{field.label}</legend>
        {field.hint ? (
          <p id={hintId} className={styles.hint}>
            {field.hint}
          </p>
        ) : null}
        <div className={styles.filterOptions}>
          {field.kind === 'multi' ? (
            <label className={styles.checkboxRow}>
              <input
                type="checkbox"
                checked={selected.length === 0}
                onChange={() => {
                  onChange('');
                }}
              />
              {field.allLabel}
            </label>
          ) : null}
          {field.options.map((option) => (
            <label key={option.value} className={styles.checkboxRow}>
              {field.kind === 'multi' ? (
                <input
                  type="checkbox"
                  checked={selected.includes(option.value)}
                  onChange={(event) => {
                    onChange(
                      joinList(
                        event.target.checked
                          ? [...selected, option.value]
                          : selected.filter((item) => item !== option.value),
                      ),
                    );
                  }}
                />
              ) : (
                <input
                  type="radio"
                  name={field.name}
                  checked={value === option.value}
                  onChange={() => {
                    onChange(option.value);
                  }}
                />
              )}
              {option.label}
            </label>
          ))}
        </div>
      </fieldset>
    );
  }

  const describedBy = error ? errorId : field.hint ? hintId : undefined;
  return (
    <div className={styles.filterGroup}>
      <label htmlFor={id} className={styles.filterLegend}>
        {field.label}
      </label>
      {field.kind === 'select' ? (
        <select
          id={id}
          className="form-control"
          value={value}
          aria-describedby={describedBy}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        >
          <option value="">{field.anyLabel}</option>
          {field.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      ) : (
        <input
          id={id}
          type="text"
          className="form-control"
          value={value}
          maxLength={field.maxLength}
          placeholder={field.placeholder}
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      )}
      {error ? (
        <p id={errorId} className="field-error">
          {error}
        </p>
      ) : field.hint ? (
        <p id={hintId} className={styles.hint}>
          {field.hint}
        </p>
      ) : null}
    </div>
  );
}
