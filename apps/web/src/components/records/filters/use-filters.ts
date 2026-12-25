'use client';

import { useSearchParams } from 'next/navigation';
import { useMemo } from 'react';

import { useParamWriter } from '../url-state';
import {
  clearedFilters,
  type FilterChip,
  type FilterField,
  filterChips,
  filterParamChanges,
  type FilterValues,
  readFilters,
  withoutChip,
} from './filter-model';

export interface FiltersState {
  readonly fields: readonly FilterField[];
  /** The applied values (from the URL). */
  readonly values: FilterValues;
  /** How many filter values are applied (one per chip): the number on the Filters button. */
  readonly count: number;
  readonly chips: readonly FilterChip[];
  readonly apply: (values: FilterValues) => void;
  readonly remove: (chip: FilterChip) => void;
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

  const chips = useMemo(() => filterChips(fields, values), [fields, values]);

  return {
    fields,
    values,
    count: chips.length,
    chips,
    apply: (next) => {
      write({ ...filterParamChanges(fields, next), page: null });
    },
    remove: (chip) => {
      // Read the address at call time, as the writer does, not the values of the last render.
      const current = readFilters(fields, new URLSearchParams(window.location.search));
      write({ ...filterParamChanges(fields, withoutChip(fields, current, chip)), page: null });
    },
    clearAll: () => {
      write({ ...filterParamChanges(fields, clearedFilters(fields)), page: null });
    },
  };
}
