'use client';

import { useSearchParams } from 'next/navigation';
import { useMemo } from 'react';

import { useParamWriter } from './url-state';

export type StatusFilter = 'active' | 'archived' | 'all';
export type SortOrder = 'asc' | 'desc';

/** Page sizes offered by the list footer (the API accepts up to 100). */
export const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 10;

export interface ListState {
  readonly search: string;
  readonly status: StatusFilter;
  readonly page: number;
  readonly pageSize: number;
  readonly sort: string;
  readonly order: SortOrder;
}

export interface ListDefaults {
  readonly sort: string;
  readonly order: SortOrder;
  readonly sortFields: readonly string[];
}

const STATUSES: readonly StatusFilter[] = ['active', 'archived', 'all'];

interface ParamReader {
  get(name: string): string | null;
}

/**
 * Reads the list state from query parameters. Unknown values fall back to
 * the defaults (the API validates them again): active records, page 1,
 * {@link DEFAULT_PAGE_SIZE} rows.
 */
export function parseListState(params: ParamReader, defaults: ListDefaults): ListState {
  const status = params.get('status');
  const sort = params.get('sort');
  const order = params.get('order');
  const page = Number(params.get('page'));
  const size = Number(params.get('size'));
  return {
    search: params.get('search') ?? '',
    status: STATUSES.includes(status as StatusFilter) ? (status as StatusFilter) : 'active',
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    pageSize: (PAGE_SIZE_OPTIONS as readonly number[]).includes(size) ? size : DEFAULT_PAGE_SIZE,
    sort: sort !== null && defaults.sortFields.includes(sort) ? sort : defaults.sort,
    order: order === 'asc' || order === 'desc' ? order : defaults.order,
  };
}

/**
 * List search, filters, sort, page and page size live in the URL, so a list
 * can be reloaded, bookmarked or shared and the browser back button restores
 * it. Parameters that belong to something else (an open form) are kept.
 */
export function useListState(defaults: ListDefaults) {
  const params = useSearchParams();
  const write = useParamWriter();
  const { sort: defaultSort, order: defaultOrder, sortFields } = defaults;

  const state = useMemo(
    () => parseListState(params, { sort: defaultSort, order: defaultOrder, sortFields }),
    [params, defaultSort, defaultOrder, sortFields],
  );

  const sortParams = (sort: string, order: SortOrder) =>
    sort === defaultSort && order === defaultOrder ? { sort: null, order: null } : { sort, order };

  return {
    state,
    setSearch: (search: string) => {
      write({ search, page: null });
    },
    setStatus: (status: StatusFilter) => {
      write({ status: status === 'active' ? null : status, page: null });
    },
    setPage: (page: number) => {
      write({ page: page > 1 ? String(page) : null });
    },
    setPageSize: (pageSize: number) => {
      write({ size: pageSize === DEFAULT_PAGE_SIZE ? null : String(pageSize), page: null });
    },
    setSort: (field: string, order: SortOrder) => {
      write({ ...sortParams(field, order), page: null });
    },
    toggleSort: (field: string) => {
      const order: SortOrder =
        field === state.sort ? (state.order === 'asc' ? 'desc' : 'asc') : 'asc';
      write({ ...sortParams(field, order), page: null });
    },
  };
}
