'use client';

import {
  CURRENCY_LABELS,
  CurrentExchangeRatesSchema,
  type ExchangeRate,
  ExchangeRateSchema,
  RATE_CURRENCIES,
} from '@lcs/contracts';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useId } from 'react';

import { CoinsIcon, PlusIcon } from '../../../components/icons';
import { Notice } from '../../../components/records/notice';
import { Pagination } from '../../../components/records/pagination';
import { useParamWriter } from '../../../components/records/url-state';
import { useListState } from '../../../components/records/use-list-state';
import { useRecordList } from '../../../components/records/use-record-list';
import { apiRequest } from '../../../lib/api/client';
import { describeApiError } from '../../../lib/api/form-errors';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useHasPermission } from '../../../lib/session/session-provider';
import orderStyles from '../orders/orders.module.css';
import styles from './finance.module.css';
import { rateText } from './finance-display';
import { FinanceHeader, InfoNote } from './finance-parts';
import { ScrollArea } from '../../../components/records/scroll-area';

const PATH = '/exchange-rates';

/**
 * Finance › Exchange rate history (approved Finance tabs): the rates the
 * ledger converts with, read-only. Rates are recorded under Admin › Exchange
 * rates (exchange-rates.manage); a posted entry keeps its own snapshot.
 */
export function RateHistoryScreen() {
  const params = useSearchParams();
  const write = useParamWriter();
  const canRecord = useHasPermission('exchange-rates.manage');
  const list = useListState({
    sort: 'effectiveDate',
    order: 'desc',
    sortFields: ['effectiveDate'],
  });
  const currency = params.get('currency') ?? '';
  const ids = { heading: useId(), currency: useId() };

  const current = useQuery({
    queryKey: [PATH, 'current'],
    queryFn: ({ signal }) =>
      apiRequest(`${PATH}/current`, { schema: CurrentExchangeRatesSchema, signal }),
  });
  const rates = useRecordList<ExchangeRate>({
    path: PATH,
    schema: ExchangeRateSchema,
    params: { currency: currency || undefined },
    page: list.state.page,
    pageSize: list.state.pageSize,
    loadMore: false,
  });

  return (
    <div className="page-container">
      <FinanceHeader
        title="Exchange rate history"
        subtitle="The rates deposits, expenses and payments are converted with"
        actions={
          canRecord ? (
            <Link href="/admin/exchange-rates?form=new" className="button button-primary">
              <PlusIcon size={22} />
              Record rate
            </Link>
          ) : null
        }
      />
      <div className={styles.cards}>
        {RATE_CURRENCIES.map((code) => {
          const rate = current.data?.rates[code];
          return (
            <section key={code} className={`panel ${styles.card}`} aria-label={`${code} rate`}>
              <span className={styles.cardIcon} aria-hidden="true">
                <CoinsIcon size={26} />
              </span>
              <div className={styles.cardBody}>
                <h2 className={styles.cardTitle}>
                  {code} — {CURRENCY_LABELS[code]}
                </h2>
                <p className={styles.cardCaption}>
                  {rate ? `In force since ${formatDate(rate.effectiveDate)}` : 'No rate recorded'}
                </p>
                <p className={styles.cardValue}>{rate ? rateText(code, rate.unitsPerUsd) : '—'}</p>
              </div>
            </section>
          );
        })}
      </div>
      <InfoNote>
        A posted transaction keeps the rate it was converted with; a later or corrected rate never
        changes it.
      </InfoNote>
      <div className={orderStyles.toolbarRow}>
        <label htmlFor={ids.currency} className="form-label">
          Currency
        </label>
        <select
          id={ids.currency}
          className={`form-control ${styles.compactSelect}`}
          value={currency}
          onChange={(event) => {
            write({ currency: event.target.value || null, page: null });
          }}
        >
          <option value="">All currencies</option>
          {RATE_CURRENCIES.map((code) => (
            <option key={code} value={code}>
              {code} — {CURRENCY_LABELS[code]}
            </option>
          ))}
        </select>
      </div>
      <Notice
        message={
          rates.error
            ? {
                tone: 'error',
                text: describeApiError(rates.error, 'The rates could not be loaded'),
              }
            : null
        }
      />
      <section className={`panel ${orderStyles.tableCard}`} aria-labelledby={ids.heading}>
        <h2 id={ids.heading} className="visually-hidden">
          Rate history
        </h2>
        <ScrollArea className={styles.tableScroll}>
          <table className={`data-table ${styles.ledgerTable}`} aria-busy={rates.fetching}>
            <thead>
              <tr>
                <th scope="col">Currency</th>
                <th scope="col">Rate</th>
                <th scope="col">Effective date</th>
                <th scope="col" className={styles.wideOnly}>
                  Set by
                </th>
                <th scope="col" className={styles.desktopOnly}>
                  Recorded
                </th>
                <th scope="col" className={styles.desktopOnly}>
                  Note
                </th>
              </tr>
            </thead>
            <tbody>
              {rates.items.length === 0 ? (
                <tr>
                  <td colSpan={6} className={orderStyles.emptyCell}>
                    {rates.fetching ? 'Loading…' : 'No rates recorded.'}
                  </td>
                </tr>
              ) : (
                rates.items.map((rate) => (
                  <tr key={rate.id}>
                    <td>{rate.currency}</td>
                    <td>{rateText(rate.currency, rate.unitsPerUsd)}</td>
                    <td>{formatDate(rate.effectiveDate)}</td>
                    <td className={styles.wideOnly}>{rate.recordedBy.displayName}</td>
                    <td className={styles.desktopOnly}>{formatDateTime(rate.createdAt)}</td>
                    <td className={styles.desktopOnly}>{rate.note ?? '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </ScrollArea>
        {rates.total !== null && rates.total > 0 ? (
          <Pagination
            page={rates.page}
            pageSize={rates.pageSize}
            total={rates.total}
            noun="rates"
            onPage={list.setPage}
            onPageSize={list.setPageSize}
          />
        ) : null}
      </section>
    </div>
  );
}
