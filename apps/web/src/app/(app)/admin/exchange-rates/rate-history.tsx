'use client';

import {
  CURRENCY_LABELS,
  type ExchangeRate,
  ExchangeRateSchema,
  RATE_CURRENCIES,
} from '@lcs/contracts';
import { useId } from 'react';

import { ClockIcon } from '../../../../components/icons';
import { type Column, DataTable } from '../../../../components/records/data-table';
import type { FilterField } from '../../../../components/records/filters/filter-model';
import { useFilters } from '../../../../components/records/filters/use-filters';
import { countText, ListToolbar } from '../../../../components/records/list-toolbar';
import { Notice } from '../../../../components/records/notice';
import { LoadMore, Pagination } from '../../../../components/records/pagination';
import styles from '../../../../components/records/records.module.css';
import { useIsMobile } from '../../../../components/records/use-is-mobile';
import { useListState } from '../../../../components/records/use-list-state';
import { useRecordList } from '../../../../components/records/use-record-list';
import { describeApiError } from '../../../../lib/api/form-errors';
import { formatDate, formatDateTime, rateText } from '../../../../lib/format';

/** API path and TanStack Query key of the rates. */
export const EXCHANGE_RATES_PATH = '/exchange-rates';

const FILTER_FIELDS: readonly FilterField[] = [
  {
    kind: 'choice',
    name: 'currency',
    label: 'Currency',
    icon: 'currency',
    options: [
      { value: '', label: 'All currencies' },
      ...RATE_CURRENCIES.map((code) => ({
        value: code,
        label: `${code} (${CURRENCY_LABELS[code]})`,
      })),
    ],
    defaultValue: '',
  },
];

const COLUMNS: readonly Column<ExchangeRate>[] = [
  {
    key: 'effectiveDate',
    header: 'Effective from',
    render: (row) => formatDate(row.effectiveDate),
  },
  { key: 'currency', header: 'Currency', render: (row) => row.currency },
  {
    key: 'rate',
    header: 'Rate',
    numeric: true,
    // The card title on phones.
    primary: true,
    render: (row) => rateText(row.currency, row.unitsPerUsd),
  },
  { key: 'note', header: 'Note', render: (row) => row.note ?? '—' },
  { key: 'recordedBy', header: 'Recorded by', render: (row) => row.recordedBy.displayName },
  { key: 'createdAt', header: 'Recorded at', render: (row) => formatDateTime(row.createdAt) },
];

/** Every recorded rate, newest first: the same list under Admin and under Finance. */
export function RateHistory() {
  const mobile = useIsMobile();
  const titleId = useId();
  const rowIdPrefix = useId();
  const list = useListState({
    sort: 'effectiveDate',
    order: 'desc',
    sortFields: ['effectiveDate'],
  });
  const filters = useFilters(FILTER_FIELDS);
  const history = useRecordList({
    path: EXCHANGE_RATES_PATH,
    schema: ExchangeRateSchema,
    params: { currency: filters.values.currency || undefined },
    page: list.state.page,
    pageSize: list.state.pageSize,
    loadMore: mobile,
  });

  return (
    <section className={styles.listSection} aria-labelledby={titleId}>
      <h2 id={titleId} className="visually-hidden">
        Rate history
      </h2>
      <ListToolbar count={countText(history.total, 'rate')} filters={filters} />
      {history.error ? (
        <Notice
          message={{
            tone: 'error',
            text: describeApiError(history.error, 'The rate history could not be loaded'),
          }}
        />
      ) : null}
      <div className={mobile ? undefined : `panel ${styles.tablePanel}`}>
        <DataTable
          caption="Exchange rate history"
          columns={COLUMNS}
          rows={history.items}
          loading={history.fetching}
          emptyText="No rates recorded yet."
          idPrefix={rowIdPrefix}
          describeRow={(row) => `${row.currency} ${formatDate(row.effectiveDate)}`}
          layout={mobile ? 'cards' : 'table'}
          card={(row) => ({
            lines: [
              { label: 'Effective from', value: `From ${formatDate(row.effectiveDate)}` },
              {
                label: 'Recorded',
                icon: <ClockIcon size={18} />,
                value: `${row.recordedBy.displayName}, ${formatDateTime(row.createdAt)}`,
              },
              ...(row.note ? [{ label: 'Note', value: row.note }] : []),
            ],
          })}
        />
        {!mobile && history.total ? (
          <Pagination
            page={history.page}
            pageSize={history.pageSize}
            total={history.total}
            noun="rates"
            onPage={list.setPage}
            onPageSize={list.setPageSize}
          />
        ) : null}
      </div>
      {mobile && history.total !== null ? (
        <LoadMore
          shown={history.items.length}
          total={history.total}
          noun="rates"
          hasMore={history.hasMore}
          loading={history.loadingMore}
          onLoadMore={history.fetchMore}
        />
      ) : null}
    </section>
  );
}
