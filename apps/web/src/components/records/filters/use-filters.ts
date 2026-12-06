'use client';

import { useSearchParams } from 'next/navigation';
import { useMemo } from 'react';

import { useParamWriter } from '../url-state';
import {
  activeFilterCount,
  clearedFilters,
  type FilterChip,
  type FilterField,
  filterChips,
  filterParamChanges,
  type FilterValues,
  readFilters,
} from './filter-model';

export interface FiltersState {
  readonly fields: readonly FilterField[];
  /** The applied values (from the URL). */
  readonly values: FilterValues;
  readonly count: number;
  readonly chips: readonly FilterChip[];
  readonly apply: (values: FilterValues) => void;
  readonly remove: (name: string) => void;
  readonly clearAll: () => void;
}

/**
 * The applied filters of a list, kept in the URL. Applying, removing a chip
 * or clearing them returns the list to its first page.
 */
export function useFilters(fields: readonly FilterField[]): FiltersState {
  const params = useSearchParams();
  const write = useParamWriter();
  const values = useMemo(() => readFilters(fields, params), [fields, params]);

  return {
    fields,
    values,
    count: activeFilterCount(fields, values),
    chips: filterChips(fields, values),
    apply: (next) => {
      write({ ...filterParamChanges(fields, next), page: null });
    },
    remove: (name) => {
      write({ [name]: null, page: null });
    },
    clearAll: () => {
      write({ ...filterParamChanges(fields, clearedFilters(fields)), page: null });
    },
  };
}
