'use client';

import type { DepartmentPermissions, PermissionDescriptor } from '@lcs/contracts';
import { useEffect, useId, useRef, useState } from 'react';

import { ChevronDownIcon, CloseIcon, SearchIcon } from '../../../../components/icons';
import styles from '../../../../components/records/records.module.css';
import roleStyles from './user-roles.module.css';

export interface DepartmentChange {
  readonly departmentId: string;
  readonly version: number;
  readonly granted: boolean;
}

interface PermissionDialogProps {
  /** The permission being edited; null keeps the dialog closed. */
  readonly permission: PermissionDescriptor | null;
  readonly departments: readonly DepartmentPermissions[];
  readonly busy: boolean;
  readonly error: string | null;
  /** Only the departments whose grant changes, with the versions that were read. */
  readonly onSave: (changes: readonly DepartmentChange[]) => void;
  readonly onClose: () => void;
}

function holderIds(departments: readonly DepartmentPermissions[], code: string): Set<string> {
  return new Set(
    departments
      .filter((department) => (department.permissionCodes as readonly string[]).includes(code))
      .map((department) => department.id),
  );
}

/**
 * "Edit <permission>": the name and description are fixed in the permission
 * catalogue (ADR 0012) and shown read only; the departments that hold the
 * permission are chosen in a checklist and shown as removable chips.
 */
export function PermissionDialog(props: PermissionDialogProps) {
  const { permission, departments, busy, onClose } = props;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const leadId = useId();
  const nameId = useId();
  const descriptionId = useId();
  const pickerLabelId = useId();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const open = permission !== null;
  const code = permission?.code ?? '';

  // Start from the current grants each time the dialog opens.
  const departmentsRef = useRef(departments);
  useEffect(() => {
    departmentsRef.current = departments;
  }, [departments]);
  useEffect(() => {
    if (code !== '') setSelected(holderIds(departmentsRef.current, code));
  }, [code]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const changes: DepartmentChange[] = [];
  if (permission) {
    const before = holderIds(departments, permission.code);
    for (const department of departments) {
      const granted = selected.has(department.id);
      if (granted !== before.has(department.id)) {
        changes.push({ departmentId: department.id, version: department.version, granted });
      }
    }
  }

  const chosen = departments.filter((department) => selected.has(department.id));
  const toggle = (id: string, on: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  return (
    <dialog
      ref={dialogRef}
      className={`${styles.dialog} ${roleStyles.editDialog}`}
      aria-labelledby={titleId}
      aria-describedby={leadId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        // A click on the backdrop closes the dialog.
        if (event.target === dialogRef.current) onClose();
      }}
    >
      {permission ? (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            props.onSave(changes);
          }}
        >
          <div className={styles.dialogBody}>
            <div className={roleStyles.dialogHeader}>
              <h2 id={titleId} className={styles.dialogTitle}>
                Edit {permission.label}
              </h2>
              <button
                type="button"
                className={styles.closeButton}
                aria-label="Close"
                disabled={busy}
                onClick={onClose}
              >
                <CloseIcon size={20} />
              </button>
            </div>
            <p id={leadId} className="helper-text">
              Users in these departments can use what this permission allows.
            </p>

            <div className={roleStyles.dialogField}>
              <label htmlFor={nameId} className={roleStyles.fieldLabel}>
                Name
              </label>
              <input
                id={nameId}
                className="form-control"
                value={permission.label}
                readOnly
                aria-describedby={`${nameId}-hint`}
              />
              <span id={`${nameId}-hint`} className={styles.hint}>
                Code {permission.code} · names and descriptions are set by the system
              </span>
            </div>

            <div className={roleStyles.dialogField}>
              <label htmlFor={descriptionId} className={roleStyles.fieldLabel}>
                Description
              </label>
              <textarea
                id={descriptionId}
                className="form-control"
                value={permission.description}
                rows={2}
                readOnly
              />
            </div>

            <div className={roleStyles.dialogField}>
              <span id={pickerLabelId} className={roleStyles.fieldLabel}>
                Departments
              </span>
              <DepartmentPicker
                labelledBy={pickerLabelId}
                departments={departments}
                selected={selected}
                disabled={busy}
                onToggle={toggle}
                onClear={() => {
                  setSelected(new Set());
                }}
              />
              {chosen.length > 0 ? (
                <ul className={roleStyles.chipList} aria-label="Selected departments">
                  {chosen.map((department) => (
                    <li key={department.id} className={roleStyles.chip}>
                      {department.name}
                      <button
                        type="button"
                        className={roleStyles.chipRemove}
                        aria-label={`Remove ${department.name}`}
                        disabled={busy}
                        onClick={() => {
                          toggle(department.id, false);
                        }}
                      >
                        <CloseIcon size={14} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <span className={styles.hint}>No department holds this permission.</span>
              )}
              {permission.moduleEnabled ? null : (
                <span className={styles.hint}>
                  This module is switched off: the grant takes effect once it is switched on.
                </span>
              )}
            </div>

            {props.error ? (
              <div className={`${styles.notice} ${styles.noticeError}`} role="alert">
                {props.error}
              </div>
            ) : null}
          </div>
          <div className={styles.dialogActions}>
            <button
              type="button"
              className={`button ${styles.buttonQuiet}`}
              disabled={busy}
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="button button-primary"
              disabled={busy || changes.length === 0}
              aria-busy={busy}
            >
              {busy ? 'Saving…' : 'Save permission'}
            </button>
          </div>
        </form>
      ) : null}
    </dialog>
  );
}

/**
 * "N selected" field that opens a searchable checklist of the active
 * departments below it. Escape closes the list without closing the dialog.
 */
function DepartmentPicker({
  labelledBy,
  departments,
  selected,
  disabled,
  onToggle,
  onClear,
}: {
  readonly labelledBy: string;
  readonly departments: readonly DepartmentPermissions[];
  readonly selected: ReadonlySet<string>;
  readonly disabled: boolean;
  readonly onToggle: (id: string, on: boolean) => void;
  readonly onClear: () => void;
}) {
  const panelId = useId();
  const searchId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const needle = query.trim().toLowerCase();
  const options = departments.filter(
    (department) => needle === '' || department.name.toLowerCase().includes(needle),
  );

  const close = () => {
    setOpen(false);
    setQuery('');
    triggerRef.current?.focus();
  };

  return (
    <div
      className={roleStyles.picker}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      }}
    >
      <div className={roleStyles.pickerField}>
        <button
          ref={triggerRef}
          type="button"
          className={roleStyles.pickerTrigger}
          aria-labelledby={`${labelledBy} ${panelId}-value`}
          aria-expanded={open}
          aria-controls={panelId}
          disabled={disabled}
          onClick={() => {
            if (open) close();
            else setOpen(true);
          }}
        >
          <span id={`${panelId}-value`}>
            {selected.size === 0 ? 'None selected' : `${String(selected.size)} selected`}
          </span>
          <ChevronDownIcon
            size={18}
            className={open ? roleStyles.pickerChevronOpen : roleStyles.pickerChevron}
          />
        </button>
        {selected.size > 0 ? (
          <button
            type="button"
            className={roleStyles.pickerClear}
            aria-label="Remove all departments"
            disabled={disabled}
            onClick={onClear}
          >
            <CloseIcon size={16} />
          </button>
        ) : null}
      </div>
      {open ? (
        <div id={panelId} className={roleStyles.pickerPanel}>
          <div className={`${styles.searchBox} ${roleStyles.pickerSearch}`}>
            <label htmlFor={searchId} className="visually-hidden">
              Search departments
            </label>
            <SearchIcon size={16} />
            <input
              id={searchId}
              type="search"
              className="form-control"
              placeholder="Search"
              value={query}
              maxLength={100}
              autoFocus
              onChange={(event) => {
                setQuery(event.target.value);
              }}
            />
          </div>
          <fieldset className={roleStyles.pickerOptions}>
            <legend className="visually-hidden">Departments</legend>
            {options.length === 0 ? (
              <span className={styles.hint}>No departments match “{query.trim()}”.</span>
            ) : (
              options.map((department) => (
                <label key={department.id} className={styles.checkboxRow}>
                  <input
                    type="checkbox"
                    checked={selected.has(department.id)}
                    disabled={disabled}
                    onChange={(event) => {
                      onToggle(department.id, event.target.checked);
                    }}
                  />
                  {department.name}
                </label>
              ))
            )}
          </fieldset>
        </div>
      ) : null}
    </div>
  );
}
