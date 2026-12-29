'use client';

import { useId } from 'react';

import { ChevronDownIcon, SortIcon } from '../icons';
import type { Column } from './data-table';
import styles from './records.module.css';
import type { SortOrder } from './use-list-state';

/** One choice of the Sort button: a field and its direction together. */
export interface SortOption {
  /** `field:order`, as the API takes them, e.g. "orderDate:desc". */
  readonly value: `${string}:${SortOrder}`;
  readonly field: string;
  readonly direction: string;
}

/** Both directions of every sortable column, so the button and the headers always agree. */
export function columnSortOptions<T>(columns: readonly Column<T>[]): SortOption[] {
  return columns.flatMap(({ sortField, sortAs, header }): SortOption[] => {
    if (!sortField) return [];
    return sortAs === 'newest'
      ? [
          { value: `${sortField}:desc`, field: header, direction: 'newest' },
          { value: `${sortField}:asc`, field: header, direction: 'oldest' },
        ]
      : [
          { value: `${sortField}:asc`, field: header, direction: 'A–Z' },
          { value: `${sortField}:desc`, field: header, direction: 'Z–A' },
        ];
  });
}

/** The toolbar's Sort button. The native select lies over the visible face. */
export function SortMenu({
  label,
  options,
  sort,
  order,
  onSort,
}: {
  /** Read to screen readers, e.g. "Sort orders". */
  readonly label: string;
  readonly options: readonly SortOption[];
  readonly sort: string;
  readonly order: SortOrder;
  readonly onSort: (field: string, order: SortOrder) => void;
}) {
  const id = useId();
  const current = options.find((option) => option.value === `${sort}:${order}`) ?? options[0];
  if (!current) return null;
  return (
    <div className={styles.sortBox}>
      <span className={styles.sortFace} aria-hidden="true">
        <SortIcon size={20} />
        <span className={styles.sortCurrent}>
          Sort: <strong>{current.field}</strong> ({current.direction})
        </span>
        <span className={styles.sortShort}>Sort</span>
        <ChevronDownIcon size={18} />
      </span>
      <label htmlFor={id} className="visually-hidden">
        {label}
      </label>
      <select
        id={id}
        className={styles.sortSelect}
        value={current.value}
        onChange={(event) => {
          const [field = '', direction] = event.target.value.split(':');
          onSort(field, direction === 'asc' ? 'asc' : 'desc');
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.field} ({option.direction})
          </option>
        ))}
      </select>
    </div>
  );
}
