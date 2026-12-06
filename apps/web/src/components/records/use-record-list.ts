'use client';

import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { z } from 'zod';

import { apiRequestPage, type PageResult, queryString } from '../../lib/api/client';

type QueryParams = Readonly<Record<string, string | number | boolean | undefined>>;

export interface RecordListOptions<T> {
  /** API collection path, e.g. `/customers`. Also the first part of every query key. */
  readonly path: string;
  readonly schema: z.ZodType<T>;
  /** Filters and sort; the hook adds `page` and `pageSize`. */
  readonly params: QueryParams;
  readonly page: number;
  readonly pageSize: number;
  /** Phones show "Load more" (pages accumulate) instead of page numbers. */
  readonly loadMore: boolean;
}

export interface RecordList<T> {
  readonly items: readonly T[];
  /** Null until the first page arrives. */
  readonly total: number | null;
  /** The page shown (paged mode); 1 in load-more mode. */
  readonly page: number;
  readonly pageSize: number;
  readonly fetching: boolean;
  readonly error: unknown;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly fetchMore: () => void;
}

/**
 * Loads a paginated list either one page at a time (tables) or as a growing
 * list (mobile cards with "Load more"). Both share the `[path, ...]` key
 * prefix, so invalidating `[path]` after a change refreshes either.
 */
export function useRecordList<T>(options: RecordListOptions<T>): RecordList<T> {
  const { path, schema, params, pageSize, loadMore } = options;

  const paged = useQuery({
    queryKey: [path, 'list', { ...params, page: options.page, pageSize }],
    queryFn: ({ signal }) =>
      apiRequestPage(`${path}${queryString({ ...params, page: options.page, pageSize })}`, {
        schema,
        signal,
      }),
    placeholderData: keepPreviousData,
    enabled: !loadMore,
  });

  const growing = useInfiniteQuery({
    queryKey: [path, 'infinite', { ...params, pageSize }],
    queryFn: ({ signal, pageParam }) =>
      apiRequestPage(`${path}${queryString({ ...params, page: pageParam, pageSize })}`, {
        schema,
        signal,
      }),
    initialPageParam: 1,
    getNextPageParam: (last: PageResult<T>) =>
      last.page * last.pageSize < last.total ? last.page + 1 : undefined,
    enabled: loadMore,
  });

  if (loadMore) {
    const pages = growing.data?.pages ?? [];
    const last = pages.at(-1);
    return {
      items: pages.flatMap((result) => result.items),
      total: last?.total ?? null,
      page: 1,
      pageSize,
      fetching: growing.isFetching,
      error: growing.error,
      hasMore: growing.hasNextPage,
      loadingMore: growing.isFetchingNextPage,
      fetchMore: () => {
        void growing.fetchNextPage();
      },
    };
  }

  return {
    items: paged.data?.items ?? [],
    total: paged.data?.total ?? null,
    page: paged.data?.page ?? options.page,
    pageSize,
    fetching: paged.isFetching,
    error: paged.error,
    hasMore: false,
    loadingMore: false,
    fetchMore: () => undefined,
  };
}
