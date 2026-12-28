'use client';

import { type SyntheticEvent, useEffect, useId, useRef, useState } from 'react';

import { CloseIcon } from '../../icons';
import styles from '../records.module.css';
import {
  clearedFilters,
  emptyValue,
  type FilterField,
  type FilterValues,
  hasSelection,
} from './filter-model';
import { FilterSection } from './filter-section';

interface FilterFormProps {
  readonly fields: readonly FilterField[];
  /** The applied values; the panel edits a copy until it is applied. */
  readonly values: FilterValues;
  /** Text of the main button for the current choices; "Apply filters" by default. */
  readonly applyLabel?: (draft: FilterValues) => string;
  readonly onApply: (values: FilterValues) => void;
  readonly onClose: () => void;
}

/**
 * The Filters panel: a centred modal dialog on wider screens, full screen on
 * phones. Built on <dialog>, which keeps focus inside and closes on Escape.
 * The form exists only while the panel is open, so each opening starts from
 * the applied values and closing discards the draft.
 */
export function FilterDialog({ open, ...form }: FilterFormProps & { readonly open: boolean }) {
  const { onClose } = form;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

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
      {open ? <FilterForm {...form} titleId={titleId} /> : null}
    </dialog>
  );
}

/** One collapsible section per filter, above "Clear all" and the main button. */
function FilterForm({
  fields,
  values,
  applyLabel,
  onApply,
  onClose,
  titleId,
}: FilterFormProps & { readonly titleId: string }) {
  const applyRef = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState<FilterValues>(values);
  /** Sections the user opened or closed; the rest follow the default. */
  const [toggled, setToggled] = useState<Readonly<Record<string, boolean>>>({});
  // A lone filter has nothing to choose between, so it starts open.
  const openByDefault = fields.length === 1;

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    onApply(draft);
    onClose();
  };

  return (
    <form noValidate className={styles.filterForm} onSubmit={submit}>
      <div className={styles.filterHeader}>
        <h2 id={titleId} className={styles.dialogTitle}>
          Filters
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
        <p className={styles.filterIntro}>Choose a filter</p>
        {fields.map((field) => {
          const open = toggled[field.name] ?? openByDefault;
          return (
            <FilterSection
              key={field.name}
              field={field}
              value={draft[field.name] ?? emptyValue(field)}
              open={open}
              onToggle={() => {
                setToggled((current) => ({ ...current, [field.name]: !open }));
              }}
              onChange={(value) => {
                setDraft((current) => ({ ...current, [field.name]: value }));
              }}
            />
          );
        })}
      </div>
      <div className={styles.filterFooter}>
        {hasSelection(fields, draft) ? (
          <button
            type="button"
            className={`button ${styles.buttonQuiet}`}
            onClick={() => {
              setDraft(clearedFilters(fields));
              // This button disappears; keep keyboard focus in the footer.
              applyRef.current?.focus();
            }}
          >
            Clear all
          </button>
        ) : null}
        <button ref={applyRef} type="submit" className="button button-primary">
          {applyLabel?.(draft) ?? 'Apply filters'}
        </button>
      </div>
    </form>
  );
}
