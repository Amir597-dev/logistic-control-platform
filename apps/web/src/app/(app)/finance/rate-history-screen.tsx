'use client';

import { CURRENCY_LABELS, CurrentExchangeRatesSchema, RATE_CURRENCIES } from '@lcs/contracts';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';

import { CoinsIcon, PlusIcon } from '../../../components/icons';
import { apiRequest } from '../../../lib/api/client';
import { formatDate, rateText } from '../../../lib/format';
import { useHasPermission } from '../../../lib/session/session-provider';
import { EXCHANGE_RATES_PATH, RateHistory } from '../admin/exchange-rates/rate-history';
import styles from './finance.module.css';
import { FinanceHeader, InfoNote } from './finance-parts';

/**
 * Finance › Exchange rate history (approved Finance tabs): the rates the
 * ledger converts with, read-only. Rates are recorded under Admin › Exchange
 * rates (exchange-rates.manage); a posted entry keeps its own snapshot.
 */
export function RateHistoryScreen() {
  const canRecord = useHasPermission('exchange-rates.manage');

  const current = useQuery({
    queryKey: [EXCHANGE_RATES_PATH, 'current'],
    queryFn: ({ signal }) =>
      apiRequest(`${EXCHANGE_RATES_PATH}/current`, { schema: CurrentExchangeRatesSchema, signal }),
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
      <RateHistory />
    </div>
  );
}
