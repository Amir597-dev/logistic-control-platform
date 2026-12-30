'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { z } from 'zod';

import { ChevronDownIcon, SearchIcon } from '../../../components/icons';
import { FieldFrame } from '../../../components/records/fields';
import { apiRequest, queryString } from '../../../lib/api/client';
import styles from './orders.module.css';

const SEARCH_DELAY_MS = 250;

export interface PartyOption {
  readonly id: string;
  /** Shown in the box once chosen. */
  readonly label: string;
  /** Second line of the match in the list, e.g. the container number that was found. */
  readonly detail?: string | undefined;
}

interface PartyComboboxProps<T> {
  readonly id: string;
  readonly label: string;
  readonly placeholder: string;
  /** `/orders/customer-options` or `/orders/agent-options` (active records only). */
  readonly path: string;
  /** Extra query parameters sent with every search, e.g. `{ scope: 'all' }`. */
  readonly params?: Readonly<Record<string, string>>;
  /** Shown when nothing matches; "No active record matches" by default. */
  readonly emptyText?: string;
  readonly schema: z.ZodType<T>;
  readonly toOption: (item: T) => PartyOption;
  /** The chosen id, or '' for none. */
  readonly value: string;
  /** Label of the chosen record, shown while the box is not being typed in. */
  readonly selectedLabel: string;
  readonly onSelect: (option: PartyOption) => void;
  readonly onBlur?: () => void;
  readonly required?: boolean;
  readonly error?: string;
  readonly hint?: string;
  readonly disabled?: boolean;
}

/**
 * Searchable combo box (ARIA 1.2 combobox with a list box): typing searches
 * the API, arrow keys move through the matches, Enter chooses, Escape or
 * leaving the box keeps the earlier choice.
 */
export function PartyCombobox<T>(props: PartyComboboxProps<T>) {
  const { id, value, selectedLabel, onSelect } = props;
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(selectedLabel);
  const [search, setSearch] = useState('');
  const [active, setActive] = useState(-1);
  const listRef = useRef<HTMLUListElement>(null);
  // Enter pressed before the results for the typed text arrived: choose a single match then.
  const pendingEnter = useRef(false);

  // Follow a choice made elsewhere (form reset, latest values loaded).
  useEffect(() => {
    if (!open) setText(selectedLabel);
  }, [selectedLabel, open]);

  // What the user typed; the chosen record's label means "no search".
  const typed = text === selectedLabel ? '' : text.trim();
  useEffect(() => {
    if (!open) return undefined;
    const timer = setTimeout(() => {
      setSearch(typed);
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [typed, open]);

  const listSchema = z.array(props.schema);
  const results = useQuery({
    queryKey: [props.path, { ...props.params, search }],
    queryFn: ({ signal }) =>
      apiRequest(`${props.path}${queryString({ ...props.params, search: search || undefined })}`, {
        schema: listSchema,
        signal,
      }),
    enabled: open,
    placeholderData: keepPreviousData,
  });
  const options = (results.data ?? []).map(props.toOption);
  const settled = open && search === typed && !results.isFetching;

  useEffect(() => {
    setActive(-1);
  }, [search]);

  useEffect(() => {
    if (active < 0) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${String(active)}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const choose = (option: PartyOption) => {
    pendingEnter.current = false;
    onSelect(option);
    setText(option.label);
    setOpen(false);
  };

  useEffect(() => {
    if (!settled || !pendingEnter.current) return;
    pendingEnter.current = false;
    const [only, ...others] = options;
    if (only && others.length === 0) choose(only);
  });

  const close = () => {
    pendingEnter.current = false;
    setOpen(false);
    setText(selectedLabel);
    setSearch('');
  };

  const describedBy = props.error ? `${id}-error` : props.hint ? `${id}-hint` : undefined;
  // Only while the list is open: closed, there is no option element to refer to.
  const activeOption = open && active >= 0 ? options[active] : undefined;

  return (
    <FieldFrame
      id={id}
      label={props.label}
      required={props.required}
      hint={props.hint}
      error={props.error}
    >
      <div className={styles.combobox}>
        <SearchIcon size={18} />
        <input
          id={id}
          className="form-control"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeOption ? `${listId}-${activeOption.id}` : undefined}
          aria-invalid={props.error ? true : undefined}
          aria-required={props.required ? true : undefined}
          aria-describedby={describedBy}
          autoComplete="off"
          placeholder={props.placeholder}
          disabled={props.disabled}
          value={text}
          onFocus={(event) => {
            event.target.select();
            setOpen(true);
          }}
          onChange={(event) => {
            pendingEnter.current = false;
            setText(event.target.value);
            setOpen(true);
          }}
          onBlur={() => {
            close();
            props.onBlur?.();
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setOpen(true);
              setActive((current) => Math.min(options.length - 1, current + 1));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActive((current) => Math.max(0, current - 1));
            } else if (event.key === 'Enter' && open) {
              event.preventDefault();
              if (activeOption) choose(activeOption);
              else if (!settled) pendingEnter.current = true;
              else if (options.length === 1 && options[0]) choose(options[0]);
            } else if (event.key === 'Escape' && open) {
              event.preventDefault();
              close();
            }
          }}
        />
        <ChevronDownIcon size={18} />
        {open ? (
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label={props.label}
            className={styles.comboboxList}
          >
            {options.length === 0 ? (
              <li className={styles.comboboxEmpty} role="presentation">
                {results.isFetching
                  ? 'Searching…'
                  : (props.emptyText ?? 'No active record matches')}
              </li>
            ) : (
              options.map((option, index) => (
                <li
                  key={option.id}
                  id={`${listId}-${option.id}`}
                  data-index={index}
                  role="option"
                  aria-selected={option.id === value}
                  className={`${styles.comboboxOption}${index === active ? ` ${styles.comboboxActive}` : ''}`}
                  onMouseDown={(event) => {
                    // Keep focus in the input so blur does not close the list first.
                    event.preventDefault();
                    choose(option);
                  }}
                  onMouseEnter={() => {
                    setActive(index);
                  }}
                >
                  {option.label}
                  {option.detail ? (
                    <span className={styles.comboboxDetail}>{option.detail}</span>
                  ) : null}
                </li>
              ))
            )}
          </ul>
        ) : null}
      </div>
    </FieldFrame>
  );
}
