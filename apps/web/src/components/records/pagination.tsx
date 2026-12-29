'use client';

import { useId } from 'react';

import { ChevronLeftIcon, ChevronRightIcon } from '../icons';
import styles from './records.module.css';
import { PAGE_SIZE_OPTIONS } from './use-list-state';

export type PageItem = number | 'gap';

/**
 * Page buttons to show: always the first and last page and the pages next to
 * the current one; a run of hidden pages becomes one "gap". At most seven
 * items, so the bar keeps its width: 1 … 4 5 6 … 20.
 */
export function pageItems(page: number, pages: number): PageItem[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, index) => index + 1);
  const current = Math.min(Math.max(page, 1), pages);
  let start = Math.max(2, current - 1);
  let end = Math.min(pages - 1, current + 1);
  // Near either end, show five numbered pages so the bar does not shrink.
  if (current <= 4) {
    start = 2;
    end = 5;
  } else if (current >= pages - 3) {
    start = pages - 4;
    end = pages - 1;
  }
  const items: PageItem[] = [1];
  if (start > 2) items.push('gap');
  for (let value = start; value <= end; value += 1) items.push(value);
  if (end < pages - 1) items.push('gap');
  items.push(pages);
  return items;
}

/** "Showing 11–20 of 48 customers". */
export function rangeText(page: number, pageSize: number, total: number, noun: string): string {
  if (total === 0) return `No ${noun}`;
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(total, page * pageSize);
  return `Showing ${first}–${last} of ${total.toLocaleString('en-US')} ${noun}`;
}

interface PaginationProps {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  /** Plural noun for the summary, e.g. "customers". */
  readonly noun: string;
  readonly onPage: (page: number) => void;
  /** Offers the page-size choice when given. */
  readonly onPageSize?: (pageSize: number) => void;
}

/** Table footer: range summary, page size and numbered pages. */
export function Pagination(props: PaginationProps) {
  const { page, pageSize, total, onPage } = props;
  const sizeId = useId();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, pages);
  return (
    <div className={styles.pagination}>
      <span aria-live="polite">{rangeText(current, pageSize, total, props.noun)}</span>
      <div className={styles.paginationControls}>
        {props.onPageSize ? (
          <>
            <label htmlFor={sizeId} className="visually-hidden">
              Rows per page
            </label>
            <select
              id={sizeId}
              className={`form-control ${styles.select} ${styles.pageSize}`}
              value={pageSize}
              onChange={(event) => props.onPageSize?.(Number(event.target.value))}
            >
              {PAGE_SIZE_OPTIONS.map((size) => (
                <option key={size} value={size}>
                  {size} per page
                </option>
              ))}
            </select>
          </>
        ) : null}
        {pages > 1 ? (
          <nav aria-label="Pages" className={styles.pageButtons}>
            <button
              type="button"
              className={styles.pageButton}
              aria-label="Previous page"
              disabled={current <= 1}
              onClick={() => {
                onPage(current - 1);
              }}
            >
              <ChevronLeftIcon size={18} />
            </button>
            {pageItems(current, pages).map((item, index) =>
              item === 'gap' ? (
                <span key={`gap-${String(index)}`} className={styles.pageGap} aria-hidden="true">
                  …
                </span>
              ) : (
                <button
                  key={item}
                  type="button"
                  className={`${styles.pageButton}${item === current ? ` ${styles.pageButtonCurrent}` : ''}`}
                  aria-label={`Page ${String(item)}`}
                  aria-current={item === current ? 'page' : undefined}
                  onClick={() => {
                    onPage(item);
                  }}
                >
                  {item}
                </button>
              ),
            )}
            <button
              type="button"
              className={styles.pageButton}
              aria-label="Next page"
              disabled={current >= pages}
              onClick={() => {
                onPage(current + 1);
              }}
            >
              <ChevronRightIcon size={18} />
            </button>
          </nav>
        ) : null}
      </div>
    </div>
  );
}

/** Mobile list footer: how many are shown, and a button for the next page. */
export function LoadMore({
  shown,
  total,
  noun,
  hasMore,
  loading,
  onLoadMore,
}: {
  readonly shown: number;
  readonly total: number;
  readonly noun: string;
  readonly hasMore: boolean;
  readonly loading: boolean;
  readonly onLoadMore: () => void;
}) {
  return (
    <div className={styles.loadMore}>
      <span aria-live="polite">
        {total === 0
          ? `No ${noun}`
          : `Showing ${shown.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} ${noun}`}
      </span>
      {hasMore ? (
        <button
          type="button"
          className="button button-secondary"
          disabled={loading}
          aria-busy={loading}
          onClick={onLoadMore}
        >
          {loading ? 'Loading…' : 'Load more'}
        </button>
      ) : null}
    </div>
  );
}
