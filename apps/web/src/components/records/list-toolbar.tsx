'use client';

import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

import { SearchIcon, SlidersIcon } from '../icons';
import { FilterChips } from './filters/filter-chips';
import { FilterDialog } from './filters/filter-dialog';
import type { FiltersState } from './filters/use-filters';
import styles from './records.module.css';

interface ListToolbarProps {
  readonly search?: string;
  /** Without it the toolbar has no search box (lists the API cannot search). */
  readonly onSearch?: (value: string) => void;
  readonly searchLabel?: string;
  /** Before the search box, e.g. the audit log's date range. */
  readonly leading?: ReactNode;
  /** After the Filters button, e.g. the order list's date range and sort. */
  readonly trailing?: ReactNode;
  /** The list's filters: a Filters button with a count, its panel and the applied chips. */
  readonly filters?: FiltersState;
  /** Title of the Filters panel, e.g. "Filter users". */
  readonly filterTitle?: string;
}

const SEARCH_DELAY_MS = 300;

/**
 * List toolbar from the approved template: search (applied after a short
 * pause in typing), the Filters button and its panel, and the applied
 * filters as chips with "Clear all".
 */
export function ListToolbar(props: ListToolbarProps) {
  const { search = '', onSearch, filters } = props;
  const searchId = useId();
  const [text, setText] = useState(search);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersButtonRef = useRef<HTMLButtonElement>(null);
  const onSearchRef = useRef(onSearch);
  useEffect(() => {
    onSearchRef.current = onSearch;
  }, [onSearch]);

  // Follow external changes (back button, cleared URL).
  useEffect(() => {
    setText(search);
  }, [search]);

  useEffect(() => {
    if (text.trim() === search) return undefined;
    const timer = setTimeout(() => {
      onSearchRef.current?.(text.trim());
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [text, search]);

  return (
    <div className={styles.toolbarArea}>
      <div className={styles.toolbar} role="search">
        {props.leading}
        {onSearch ? (
          <div className={styles.searchBox}>
            <label htmlFor={searchId} className="visually-hidden">
              {props.searchLabel}
            </label>
            <SearchIcon size={18} />
            <input
              id={searchId}
              type="search"
              className="form-control"
              placeholder={props.searchLabel}
              value={text}
              maxLength={100}
              onChange={(event) => {
                setText(event.target.value);
              }}
            />
          </div>
        ) : null}
        {filters && filters.fields.length > 0 ? (
          <button
            ref={filtersButtonRef}
            type="button"
            className={`button ${styles.toolbarButton}`}
            aria-haspopup="dialog"
            aria-expanded={filtersOpen}
            onClick={() => {
              setFiltersOpen(true);
            }}
          >
            <SlidersIcon size={20} />
            <span>Filters</span>
            {filters.count > 0 ? (
              <span className={styles.filterBadge}>
                {filters.count}
                <span className="visually-hidden"> applied</span>
              </span>
            ) : null}
          </button>
        ) : null}
        {props.trailing}
      </div>
      {filters ? (
        <>
          <FilterChips
            chips={filters.chips}
            onRemove={filters.remove}
            onClearAll={filters.clearAll}
          />
          <FilterDialog
            open={filtersOpen}
            title={props.filterTitle ?? 'Filters'}
            fields={filters.fields}
            values={filters.values}
            onApply={filters.apply}
            onClose={() => {
              setFiltersOpen(false);
              filtersButtonRef.current?.focus();
            }}
          />
        </>
      ) : null}
    </div>
  );
}
