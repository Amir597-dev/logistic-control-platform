'use client';

import {
  FinanceDashboardSchema,
  LEDGER_ACCOUNT_TYPE_LABELS,
  LEDGER_ACCOUNT_TYPES,
} from '@lcs/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useId } from 'react';

import {
  CoinsIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileIcon,
  InfoIcon,
  LayersIcon,
  PlusIcon,
  UserIcon,
  UsersIcon,
} from '../../../components/icons';
import { DateRangeButton } from '../../../components/records/filters/date-range-button';
import { Notice } from '../../../components/records/notice';
import { describeApiError } from '../../../lib/api/form-errors';
import { rateText } from '../../../lib/format';
import { useHasPermission } from '../../../lib/session/session-provider';
import {
  DASHBOARDS_API,
  formatSignedUsd,
  formatUsd,
  isNegative,
  REPORT_ROUTES,
  share,
} from '../reports/report-display';
import {
  ActionCenter,
  ActivityStrip,
  DashboardHeader,
  FilterSelect,
  ProgressBar,
  StatCard,
  useParamValue,
  usePeriod,
  useReport,
} from '../reports/report-parts';
import styles from '../reports/reports.module.css';
import { ScrollArea } from '../../../components/records/scroll-area';

/**
 * Finance dashboard (approved template): balances from the ledger, what was
 * posted and charged in the period, invoices outstanding and paid, current
 * exchange rates, accounts below zero and recent finance activity. There are
 * no invoice drafts and rate snapshots are always recorded (ADR 0009), so
 * those template items are not shown (ADR 0010).
 */
export function FinanceDashboard({ switcher }: { readonly switcher: ReactNode }) {
  const ids = { account: useId() };
  const canPost = useHasPermission('finance.post');
  const canCustomerReport = useHasPermission('reports.customer-transactions');
  const canEmployeeReport = useHasPermission('reports.employee-transactions');
  const period = usePeriod('month');
  const [accountType, setAccountType] = useParamValue('accountType');
  const query = useReport(
    `${DASHBOARDS_API}/finance`,
    { ...period.api, accountType: accountType || undefined },
    FinanceDashboardSchema,
  );
  const data = query.data;
  const ledger = data?.ledger ?? null;
  const invoices = data?.invoices ?? null;
  const balanceTotal = ledger
    ? Math.abs(Number(ledger.customerBalancesUsd)) + Math.abs(Number(ledger.employeeBalancesUsd))
    : 0;
  const expenseTotal = ledger
    ? Math.max(Number(ledger.customerExpensesUsd), Number(ledger.employeeExpensesUsd), 1)
    : 1;

  return (
    <div className="page-container">
      <DashboardHeader
        title="Finance Dashboard"
        subtitle="Reconcile balances, manage invoices and protect posted records"
        generatedAt={data?.generatedAt}
        refreshing={query.isFetching}
        onRefresh={() => {
          void query.refetch();
        }}
        action={
          canPost ? (
            <>
              <Link href="/finance/deposits/new" className="button button-secondary">
                <DownloadIcon size={22} />
                New deposit
              </Link>
              <Link href="/finance/expenses/new" className="button button-primary">
                <PlusIcon size={22} />
                New expense
              </Link>
            </>
          ) : null
        }
        switcher={switcher}
      />

      <section className={`panel ${styles.filterBar}`} aria-label="Dashboard filters">
        <div className={styles.filterField}>
          <span className="form-label">Date</span>
          <DateRangeButton value={period.range} onChange={period.set} subject="Finance period" />
        </div>
        <FilterSelect
          id={ids.account}
          label="Account"
          value={accountType}
          onChange={setAccountType}
          anyLabel="All accounts"
          options={LEDGER_ACCOUNT_TYPES.map((type) => ({
            value: type,
            label: `${LEDGER_ACCOUNT_TYPE_LABELS[type]}s`,
          }))}
        />
        <div className={styles.filterField}>
          <span className="form-label">Currency</span>
          <p className={styles.muted}>USD equivalent (rate snapshots locked at posting)</p>
        </div>
      </section>

      <Notice
        message={
          query.error
            ? {
                tone: 'error',
                text: describeApiError(query.error, 'The dashboard could not be loaded'),
              }
            : null
        }
      />

      <div className={styles.cards}>
        {ledger ? (
          <>
            <StatCard
              icon={<UsersIcon size={28} />}
              label="Customer balances"
              value={formatUsd(ledger.customerBalancesUsd)}
            />
            <StatCard
              icon={<UserIcon size={28} />}
              label="Employee balances"
              value={formatUsd(ledger.employeeBalancesUsd)}
            />
            <StatCard
              icon={<LayersIcon size={28} />}
              label="Posted in period"
              value={formatUsd(ledger.postedUsd)}
              caption={`${String(ledger.postedCount)} ${ledger.postedCount === 1 ? 'transaction' : 'transactions'}`}
            />
          </>
        ) : null}
        {invoices ? (
          <StatCard
            icon={<FileIcon size={28} />}
            label="Outstanding invoices"
            value={formatUsd(invoices.outstandingUsd)}
            caption={`${String(invoices.outstandingCount)} ${invoices.outstandingCount === 1 ? 'invoice' : 'invoices'}`}
          />
        ) : null}
      </div>

      <div className={styles.splitEven}>
        {ledger ? (
          <section className={`panel ${styles.section}`} aria-labelledby="position-heading">
            <div className={styles.sectionHeader}>
              <h2 id="position-heading" className={styles.sectionTitle}>
                <LayersIcon size={28} />
                Financial position
              </h2>
              <Link href="/finance/ledger" className={styles.sectionLink}>
                Open ledger
                <ExternalLinkIcon size={18} />
              </Link>
            </div>
            <div className={styles.cards}>
              <div>
                <p className={styles.cardLabel}>Customer balances</p>
                <p className={styles.cardValue}>{formatUsd(ledger.customerBalancesUsd)}</p>
              </div>
              <div>
                <p className={styles.cardLabel}>Employee balances</p>
                <p className={styles.cardValue}>{formatUsd(ledger.employeeBalancesUsd)}</p>
              </div>
            </div>
            <ProgressBar
              value={share(Math.abs(Number(ledger.customerBalancesUsd)), balanceTotal)}
              label="Customer share of all balances"
            />
            <ul className={`${styles.factList} ${styles.spaced}`}>
              <li>
                <span>
                  <CoinsIcon size={22} />
                  Customer expenses in period
                </span>
                <strong>{formatUsd(ledger.customerExpensesUsd)}</strong>
              </li>
              <li>
                <ProgressBar
                  value={share(Number(ledger.customerExpensesUsd), expenseTotal)}
                  label="Customer expenses"
                />
              </li>
              <li>
                <span>
                  <CoinsIcon size={22} />
                  Employee expenses in period
                </span>
                <strong>{formatUsd(ledger.employeeExpensesUsd)}</strong>
              </li>
              <li>
                <ProgressBar
                  value={share(Number(ledger.employeeExpensesUsd), expenseTotal)}
                  tone="warning"
                  label="Employee expenses"
                />
              </li>
            </ul>
          </section>
        ) : null}

        <ActionCenter
          title="Finance action center"
          actions={data?.actions ?? []}
          noun={['item needs attention', 'items need attention']}
        >
          {ledger && ledger.negativeBalances.length > 0 ? (
            <table className={`data-table ${styles.compactTable} ${styles.spaced}`}>
              <caption className="visually-hidden">Accounts with a negative balance</caption>
              <thead>
                <tr>
                  <th scope="col">Account below zero</th>
                  <th scope="col" className={styles.numeric}>
                    Balance
                  </th>
                </tr>
              </thead>
              <tbody>
                {ledger.negativeBalances.map((account) => {
                  const canOpen =
                    account.accountType === 'CUSTOMER' ? canCustomerReport : canEmployeeReport;
                  const href = `${
                    account.accountType === 'CUSTOMER'
                      ? REPORT_ROUTES.customerTransactions
                      : REPORT_ROUTES.employeeTransactions
                  }?${account.accountType === 'CUSTOMER' ? 'customerId' : 'employeeId'}=${account.id}&${
                    account.accountType === 'CUSTOMER' ? 'customerId' : 'employeeId'
                  }Label=${encodeURIComponent(`${account.name} · ${account.code}`)}&range=all`;
                  return (
                    <tr key={account.id}>
                      <td>
                        {canOpen ? (
                          <Link href={href} className={styles.rowLink}>
                            {account.name}
                          </Link>
                        ) : (
                          account.name
                        )}{' '}
                        <span className={styles.muted}>{account.code}</span>
                      </td>
                      <td className={`${styles.numeric} ${styles.negative}`}>
                        {formatUsd(account.balanceUsd)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : null}
        </ActionCenter>
      </div>

      <div className={`${styles.splitThree} ${styles.spaced}`}>
        {ledger ? (
          <section className={`panel ${styles.section}`} aria-labelledby="recent-heading">
            <h2 id="recent-heading" className={styles.sectionTitle}>
              <FileIcon size={28} />
              Recent posted transactions
            </h2>
            <ScrollArea className={`${styles.tableScroll} ${styles.spaced}`}>
              <table className={`data-table ${styles.compactTable}`}>
                <thead>
                  <tr>
                    <th scope="col">Transaction</th>
                    <th scope="col" className={styles.notMobile}>
                      Account
                    </th>
                    <th scope="col">Type</th>
                    <th scope="col" className={styles.numeric}>
                      USD value
                    </th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.recent.length === 0 ? (
                    <tr>
                      <td colSpan={5} className={styles.empty}>
                        Nothing posted yet.
                      </td>
                    </tr>
                  ) : (
                    ledger.recent.map((entry) => (
                      <tr key={entry.id}>
                        <td>
                          <Link href={`/finance/ledger/${entry.id}`} className={styles.rowLink}>
                            {entry.number}
                          </Link>
                        </td>
                        <td className={styles.notMobile}>{entry.accountName}</td>
                        <td>{entry.typeLabel}</td>
                        <td
                          className={`${styles.numeric} ${isNegative(entry.signedUsd) ? styles.negative : styles.positive}`}
                        >
                          {formatSignedUsd(entry.signedUsd)}
                        </td>
                        <td>
                          <span
                            className={`status ${entry.reversed ? 'status-danger' : 'status-completed'}`}
                          >
                            {entry.reversed ? 'Reversed' : 'Posted'}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </ScrollArea>
            <Link href="/finance/ledger" className={`${styles.sectionLink} ${styles.spaced}`}>
              <ExternalLinkIcon size={18} />
              View all transactions
            </Link>
          </section>
        ) : null}

        {invoices ? (
          <section className={`panel ${styles.section}`} aria-labelledby="invoice-heading">
            <h2 id="invoice-heading" className={styles.sectionTitle}>
              <FileIcon size={28} />
              Invoice position
            </h2>
            <ul className={`${styles.factList} ${styles.spaced}`}>
              <li>
                <span>Issued in period ({invoices.issuedCount})</span>
                <strong>{formatUsd(invoices.issuedUsd)}</strong>
              </li>
              <li>
                <ProgressBar value={100} label="Issued" />
              </li>
              <li>
                <span>Outstanding ({invoices.outstandingCount})</span>
                <strong>{formatUsd(invoices.outstandingUsd)}</strong>
              </li>
              <li>
                <ProgressBar
                  value={share(
                    Number(invoices.outstandingUsd),
                    Math.max(Number(invoices.issuedUsd), Number(invoices.outstandingUsd), 1),
                  )}
                  tone="warning"
                  label="Outstanding"
                />
              </li>
              <li>
                <span>Paid in period</span>
                <strong>{formatUsd(invoices.paidUsd)}</strong>
              </li>
              <li>
                <ProgressBar
                  value={share(
                    Number(invoices.paidUsd),
                    Math.max(Number(invoices.issuedUsd), Number(invoices.paidUsd), 1),
                  )}
                  tone="success"
                  label="Paid"
                />
              </li>
            </ul>
            <Link href="/finance/invoices" className={`${styles.sectionLink} ${styles.spaced}`}>
              <ExternalLinkIcon size={18} />
              Open invoices
            </Link>
          </section>
        ) : null}

        {data?.rates ? (
          <section className={`panel ${styles.section}`} aria-labelledby="rates-heading">
            <h2 id="rates-heading" className={styles.sectionTitle}>
              <CoinsIcon size={28} />
              Currency snapshots
            </h2>
            <ul className={`${styles.factList} ${styles.spaced}`}>
              {data.rates.map((rate) => (
                <li key={rate.currency}>
                  <span>
                    <CoinsIcon size={22} />
                    <strong>
                      {rate.unitsPerUsd
                        ? rateText(rate.currency, rate.unitsPerUsd)
                        : `${rate.currency} —`}
                    </strong>
                  </span>
                </li>
              ))}
            </ul>
            <p className={`${styles.infoStrip} ${styles.spaced}`}>
              <InfoIcon size={20} />
              Rate snapshots remain immutable after posting.
            </p>
            <Link
              href="/finance/exchange-rates"
              className={`${styles.sectionLink} ${styles.spaced}`}
            >
              <ExternalLinkIcon size={18} />
              View rate history
            </Link>
          </section>
        ) : null}
      </div>

      <div className={styles.spaced}>
        <ActivityStrip title="Recent finance activity" items={data?.activity ?? []} />
      </div>
    </div>
  );
}
