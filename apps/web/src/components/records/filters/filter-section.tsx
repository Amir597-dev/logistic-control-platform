'use client';

import { type ReactElement, useId, useRef, useState } from 'react';

import {
  BuildingIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  CoinsIcon,
  ContainerIcon,
  DocumentLinesIcon,
  FileIcon,
  GridIcon,
  HashIcon,
  LayersIcon,
  PencilIcon,
  SearchIcon,
  SortIcon,
  TruckIcon,
  UserIcon,
  UsersIcon,
} from '../../icons';
import styles from '../records.module.css';
import {
  emptyValue,
  type FilterField,
  type FilterIcon,
  filterSummary,
  isLongList,
  joinList,
  OPTION_LIMIT,
  type OptionField,
  splitList,
  visibleOptions,
} from './filter-model';

/** One icon per subject, so the same filter looks the same on every screen. */
const ICONS: Readonly<Record<FilterIcon, (props: { readonly size?: number }) => ReactElement>> = {
  action: PencilIcon,
  agent: BuildingIcon,
  currency: CoinsIcon,
  department: LayersIcon,
  expense: FileIcon,
  id: HashIcon,
  module: GridIcon,
  operation: TruckIcon,
  party: UsersIcon,
  record: DocumentLinesIcon,
  shipment: ContainerIcon,
  status: CheckCircleIcon,
  transaction: SortIcon,
  user: UserIcon,
};

interface FilterControlProps<Field extends FilterField = FilterField> {
  readonly field: Field;
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Id of the section title, which names the control. */
  readonly labelId: string;
}

/**
 * One filter of the panel: a row with its icon, name and chosen values that
 * opens to show the options. "Clear" returns only this filter to its default.
 */
export function FilterSection({
  field,
  value,
  open,
  onToggle,
  onChange,
}: {
  readonly field: FilterField;
  readonly value: string;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly onChange: (value: string) => void;
}) {
  const id = useId();
  const labelId = `${id}-label`;
  const contentId = `${id}-content`;
  const toggleRef = useRef<HTMLButtonElement>(null);
  const FieldIcon = ICONS[field.icon];
  const summary = filterSummary(field, value);
  const control = { value, onChange, labelId };

  return (
    <section className={styles.filterSection}>
      <div className={styles.filterSectionHeader}>
        <h3 className={styles.filterSectionTitle}>
          <button
            ref={toggleRef}
            type="button"
            className={styles.filterToggle}
            aria-expanded={open}
            aria-controls={contentId}
            onClick={onToggle}
          >
            <FieldIcon size={20} />
            <span className={styles.filterToggleText}>
              <span id={labelId}>{field.label}</span>
              {summary ? (
                <span className={styles.filterSummary} title={summary}>
                  <span className="visually-hidden">: </span>
                  {summary}
                </span>
              ) : null}
            </span>
            <ChevronDownIcon size={18} className={styles.filterChevron} />
          </button>
        </h3>
        {summary ? (
          <button
            type="button"
            className={styles.filterClear}
            aria-label={`Clear ${field.label}`}
            onClick={() => {
              onChange(emptyValue(field));
              // This button disappears; keep keyboard focus in the section.
              toggleRef.current?.focus();
            }}
          >
            Clear
          </button>
        ) : null}
      </div>
      <div id={contentId} className={styles.filterContent} hidden={!open}>
        {field.kind === 'text' ? (
          <TextControl {...control} field={field} />
        ) : (
          <OptionsControl {...control} field={field} />
        )}
      </div>
    </section>
  );
}

/**
 * Checkboxes (any number) or radio buttons (one). Nothing chosen means no
 * restriction. Long lists get a search box and show their first options until
 * "Show all".
 */
function OptionsControl({ field, value, onChange, labelId }: FilterControlProps<OptionField>) {
  const id = useId();
  const hintId = `${id}-hint`;
  const firstOptionRef = useRef<HTMLInputElement>(null);
  const multiple = field.kind === 'multi';
  const selected = multiple ? splitList(value) : [value];
  // An empty option ("All charges") means no filter, which "Clear" already does.
  const options = field.options.filter((option) => option.value !== '');
  const long = isLongList(options);
  const beyondLimit = (item: string) =>
    options.findIndex((option) => option.value === item) >= OPTION_LIMIT;

  const [search, setSearch] = useState('');
  // A chosen option is never left out of the list.
  const [showAll, setShowAll] = useState(() => selected.some(beyondLimit));
  const shown = visibleOptions(options, search, showAll);

  const choose = (item: string, checked: boolean) => {
    if (beyondLimit(item)) setShowAll(true);
    if (!multiple) onChange(item);
    else
      onChange(
        joinList(checked ? [...selected, item] : selected.filter((entry) => entry !== item)),
      );
  };

  return (
    <div
      role={multiple ? 'group' : 'radiogroup'}
      aria-labelledby={labelId}
      aria-describedby={field.hint ? hintId : undefined}
    >
      {field.hint ? (
        <p id={hintId} className={styles.filterHint}>
          {field.hint}
        </p>
      ) : null}
      {long ? (
        <div className={styles.filterSearch}>
          <SearchIcon size={18} />
          <input
            type="search"
            className="form-control"
            placeholder="Search"
            aria-label={`Search ${field.label}`}
            value={search}
            maxLength={100}
            autoComplete="off"
            onChange={(event) => {
              setSearch(event.target.value);
            }}
            onKeyDown={(event) => {
              // Enter here would apply the whole panel.
              if (event.key === 'Enter') event.preventDefault();
            }}
          />
        </div>
      ) : null}
      {shown.map((option, index) => (
        <label key={option.value} className={styles.filterOption}>
          <input
            ref={index === 0 ? firstOptionRef : undefined}
            type={multiple ? 'checkbox' : 'radio'}
            name={id}
            checked={selected.includes(option.value)}
            onChange={(event) => {
              choose(option.value, event.target.checked);
            }}
          />
          {option.label}
        </label>
      ))}
      {shown.length === 0 ? (
        <p className={styles.filterHint} role="status">
          {search.trim() === '' ? 'No options available' : 'No matches'}
        </p>
      ) : null}
      {long && !showAll && search.trim() === '' ? (
        <button
          type="button"
          className={styles.filterShowAll}
          onClick={() => {
            setShowAll(true);
            // This button disappears; keep keyboard focus in the list.
            firstOptionRef.current?.focus();
          }}
        >
          Show all {options.length}
        </button>
      ) : null}
    </div>
  );
}

function TextControl({
  field,
  value,
  onChange,
  labelId,
}: FilterControlProps<Extract<FilterField, { kind: 'text' }>>) {
  const hintId = useId();
  return (
    <>
      <input
        type="text"
        className="form-control"
        value={value}
        maxLength={field.maxLength}
        placeholder={field.placeholder}
        autoComplete="off"
        aria-labelledby={labelId}
        aria-describedby={field.hint ? hintId : undefined}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {field.hint ? (
        <p id={hintId} className={styles.hint}>
          {field.hint}
        </p>
      ) : null}
    </>
  );
}
