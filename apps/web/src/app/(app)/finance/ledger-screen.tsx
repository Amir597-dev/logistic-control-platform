'use client';

import {
  CURRENCIES,
  CURRENCY_LABELS,
  EXPENSE_SCOPE_LABELS,
  FinanceOverviewSchema,
  InvoiceOverviewSchema,
  LEDGER_ACCOUNT_TYPE_LABELS,
  LEDGER_ACCOUNT_TYPES,
  LEDGER_ENTRY_KIND_LABELS,
  LEDGER_ENTRY_KINDS,
  LEDGER_ENTRY_STATUSES,
  type LedgerEntryDetail,
  type LedgerEntrySummary,
  LedgerEntrySummarySchema,
  PAYMENT_METHOD_LABELS,
} from '@lcs/contracts';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type ReactNode, useId, useMemo } from 'react';

import {
  ChevronDownIcon,
  ClockIcon,
  CloseIcon,
  CoinsIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileIcon,
  LayersIcon,
  PlusIcon,
  SortIcon,
  UndoIcon,
  UserIcon,
  UsersIcon,
} from '../../../components/icons';
import { addDays, parseDayRange } from '../../../components/records/filters/date-range';
import { DateRangeButton } from '../../../components/records/filters/date-range-button';
import type { FilterField } from '../../../components/records/filters/filter-model';
import { useFilters } from '../../../components/records/filters/use-filters';
import { ListToolbar } from '../../../components/records/list-toolbar';
import { Notice } from '../../../components/records/notice';
import { Pagination } from '../../../components/records/pagination';
import { useParamWriter } from '../../../components/records/url-state';
import { useDetailReveal } from '../../../components/records/use-detail-reveal';
import { useIsMobile } from '../../../components/records/use-is-mobile';
import { useListState } from '../../../components/records/use-list-state';
import { useRecordList } from '../../../components/records/use-record-list';
import { apiRequest } from '../../../lib/api/client';
import { describeApiError } from '../../../lib/api/form-errors';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useHasPermission, useSession } from '../../../lib/session/session-provider';
import orderStyles from '../orders/orders.module.css';
import styles from './finance.module.css';
import {
  FINANCE_PATH,
  formatMoney,
  formatSignedUsd,
  formatUsd,
  isNegative,
  LEDGER_PATH,
  LEDGER_ROUTE,
  monthLabel,
  rateShort,
  rateText,
} from './finance-display';
import { FinanceHeader, InfoNote, LedgerStatusBadge, Pairs, useLedgerEntry } from './finance-parts';
import { ScrollArea } from '../../../components/records/scroll-area';

const SORT_OPTIONS = [
  { value: 'transactionDate:desc', field: 'Transaction Date', direction: 'newest' },
  { value: 'transactionDate:asc', field: 'Transaction Date', direction: 'oldest' },
  { value: 'number:desc', field: 'Transaction ID', direction: 'newest' },
  { value: 'amountUsd:desc', field: 'USD Value', direction: 'largest' },
  { value: 'amountUsd:asc', field: 'USD Value', direction: 'smallest' },
] as const;
const SORT_FIELDS = ['transactionDate', 'number', 'amountUsd'] as const;

/**
 * Finance › Ledger (approved "Finance workspace" templates): balance cards,
 * every posted transaction with its rate snapshot, USD value and status; the
 * selected transaction is summarised below the list.
 */
export function LedgerScreen() {
  const params = useSearchParams();
  const router = useRouter();
  const write = useParamWriter();
  const mobile = useIsMobile();
  const canPost = useHasPermission('finance.post');
  const ids = { heading: useId(), sort: useId() };

  const list = useListState({ sort: 'transactionDate', order: 'desc', sortFields: SORT_FIELDS });
  const selectedId = params.get('selected');
  const detail = useDetailReveal(selectedId);
  const customerId = params.get('customerId');
  const employeeId = params.get('employeeId');
  const range = parseDayRange(params.get('from'), params.get('to'));

  const filterFields = useMemo<readonly FilterField[]>(
    () => [
      {
        kind: 'select',
        name: 'accountType',
        label: 'Account type',
        anyLabel: 'Customers and employees',
        options: LEDGER_ACCOUNT_TYPES.map((type) => ({
          value: type,
          label: LEDGER_ACCOUNT_TYPE_LABELS[type],
        })),
      },
      {
        kind: 'multi',
        name: 'kind',
        label: 'Transaction type',
        allLabel: 'All transaction types',
        options: LEDGER_ENTRY_KINDS.map((kind) => ({
          value: kind,
          label: LEDGER_ENTRY_KIND_LABELS[kind],
        })),
      },
      {
        kind: 'select',
        name: 'currency',
        label: 'Currency',
        anyLabel: 'All currencies',
        options: CURRENCIES.map((code) => ({
          value: code,
          label: `${code} — ${CURRENCY_LABELS[code]}`,
        })),
      },
      {
        kind: 'select',
        name: 'status',
        label: 'Status',
        anyLabel: 'Posted and reversed',
        options: LEDGER_ENTRY_STATUSES.map((status) => ({
          value: status,
          label: status === 'POSTED' ? 'Posted' : 'Reversed',
        })),
      },
    ],
    [],
  );
  const filters = useFilters(filterFields);

  const overview = useQuery({
    queryKey: [FINANCE_PATH, 'overview'],
    queryFn: ({ signal }) =>
      apiRequest(`${FINANCE_PATH}/overview`, { schema: FinanceOverviewSchema, signal }),
  });
  const invoicesOverview = useInvoicesOutstanding();

  const entries = useRecordList<LedgerEntrySummary>({
    path: LEDGER_PATH,
    schema: LedgerEntrySummarySchema,
    params: {
      search: list.state.search || undefined,
      accountType: filters.values.accountType || undefined,
      kind: filters.values.kind || undefined,
      currency: filters.values.currency || undefined,
      status: filters.values.status || undefined,
      customerId: customerId ?? undefined,
      employeeId: employeeId ?? undefined,
      from: range?.from,
      to: range ? addDays(range.to, 1) : undefined,
      sort: list.state.sort,
      order: list.state.order,
    },
    page: list.state.page,
    pageSize: list.state.pageSize,
    loadMore: false,
  });

  const select = (entry: LedgerEntrySummary) => {
    if (mobile) router.push(`${LEDGER_ROUTE}/${entry.id}`);
    else {
      detail.reveal(entry.id);
      write({ selected: entry.id });
    }
  };
  const sortOption =
    SORT_OPTIONS.find((option) => option.value === `${list.state.sort}:${list.state.order}`) ??
    SORT_OPTIONS[0];

  return (
    <div className="page-container">
      <FinanceHeader
        title="Finance"
        subtitle="Post deposits and expenses, reconcile balances and manage internal invoices"
        actions={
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
      />

      <div className={styles.cards}>
        <SummaryCard
          icon={<UsersIcon size={26} />}
          title="Customer balances"
          caption={`Net of ${String(overview.data?.customerAccounts ?? 0)} customer accounts`}
          value={overview.data?.customerBalancesUsd}
        />
        <SummaryCard
          icon={<UserIcon size={26} />}
          title="Employee balances"
          caption="Employee deposits less expenses"
          value={overview.data?.employeeBalancesUsd}
        />
        <SummaryCard
          icon={<LayersIcon size={26} />}
          title="Posted this month"
          caption={
            overview.data
              ? `${String(overview.data.postedThisMonthCount)} transactions in ${monthLabel(overview.data.month)}`
              : 'Total value of posted transactions'
          }
          value={overview.data?.postedThisMonthUsd}
        />
        {invoicesOverview ? (
          <SummaryCard
            icon={<FileIcon size={26} />}
            title="Outstanding invoices"
            caption="Unpaid internal invoices"
            value={invoicesOverview}
          />
        ) : null}
      </div>

      {customerId || employeeId ? (
        <p className={styles.filterNote}>
          <UserIcon size={20} />
          Showing the transactions of one {customerId ? 'customer' : 'employee'}.
          <button
            type="button"
            className={orderStyles.linkButton}
            onClick={() => {
              write({ customerId: null, employeeId: null, selected: null, page: null });
            }}
          >
            Show all transactions
          </button>
        </p>
      ) : null}

      <div className={orderStyles.toolbarRow}>
        <ListToolbar
          search={list.state.search}
          onSearch={list.setSearch}
          searchLabel="Search transaction, customer or employee"
          filters={filters}
          filterTitle="Filter transactions"
          trailing={
            <div className={orderStyles.toolbarTrailing}>
              <DateRangeButton
                value={range}
                subject="Transaction"
                emptyLabel="Date range"
                onChange={(next) => {
                  write({ from: next?.from ?? null, to: next?.to ?? null, page: null });
                }}
              />
              <div className={orderStyles.sortBox}>
                <span className={orderStyles.sortFace} aria-hidden="true">
                  <SortIcon size={20} />
                  <span className={orderStyles.notMobile}>
                    Sort: <strong>{sortOption.field}</strong> ({sortOption.direction})
                  </span>
                  <span className={orderStyles.mobileOnly}>Sort</span>
                  <ChevronDownIcon size={18} />
                </span>
                <label htmlFor={ids.sort} className="visually-hidden">
                  Sort transactions
                </label>
                <select
                  id={ids.sort}
                  className={orderStyles.sortSelect}
                  value={sortOption.value}
                  onChange={(event) => {
                    const [sort = 'transactionDate', direction = 'desc'] =
                      event.target.value.split(':');
                    const isDefault = sort === 'transactionDate' && direction === 'desc';
                    write({
                      sort: isDefault ? null : sort,
                      order: isDefault ? null : direction,
                      page: null,
                    });
                  }}
                >
                  {SORT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.field} ({option.direction})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          }
        />
        <p className={orderStyles.orderCount} aria-live="polite">
          {entries.total === null
            ? ''
            : `${String(entries.total)} ${entries.total === 1 ? 'transaction' : 'transactions'}`}
        </p>
      </div>

      <Notice
        message={
          entries.error
            ? {
                tone: 'error',
                text: describeApiError(entries.error, 'The transactions could not be loaded'),
              }
            : null
        }
      />

      <section className={`panel ${orderStyles.tableCard}`} aria-labelledby={ids.heading}>
        <h2 id={ids.heading} className="visually-hidden">
          Ledger transactions
        </h2>
        <ScrollArea className={styles.tableScroll}>
          <table className={`data-table ${styles.ledgerTable}`} aria-busy={entries.fetching}>
            <thead>
              <tr>
                <th scope="col">
                  <span className={styles.wideOnly}>Transaction ID</span>
                  <span className={styles.narrowOnly}>
                    Transaction /<br />
                    Account
                  </span>
                </th>
                <th scope="col" className={styles.wideOnly}>
                  Account
                </th>
                <th scope="col" className={styles.wideOnly}>
                  Type
                </th>
                <th scope="col">
                  <span className={styles.wideOnly}>Date</span>
                  <span className={styles.narrowOnly}>
                    Date /<br />
                    Original
                  </span>
                </th>
                <th scope="col" className={`${styles.wideOnly} ${styles.numeric}`}>
                  Original Amount
                </th>
                <th scope="col" className={styles.desktopOnly}>
                  Rate Snapshot
                </th>
                <th scope="col" className={`${styles.wideOnly} ${styles.numeric}`}>
                  USD Value
                </th>
                <th scope="col" className={styles.desktopOnly}>
                  Reference
                </th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {entries.items.length === 0 ? (
                <tr>
                  <td colSpan={9} className={orderStyles.emptyCell}>
                    {entries.fetching
                      ? 'Loading…'
                      : list.state.search || filters.count > 0 || range
                        ? 'No transaction matches these filters.'
                        : 'No transactions yet.'}
                  </td>
                </tr>
              ) : (
                entries.items.map((entry) => {
                  const selected = entry.id === selectedId;
                  return (
                    <tr
                      key={entry.id}
                      className={`${orderStyles.clickableRow}${selected ? ' is-selected' : ''}`}
                      onClick={(event) => {
                        if ((event.target as Element).closest('a, button')) return;
                        select(entry);
                      }}
                    >
                      <td>
                        <span className={styles.stack}>
                          <button
                            type="button"
                            className={styles.numberButton}
                            aria-current={selected ? 'true' : undefined}
                            onClick={() => {
                              select(entry);
                            }}
                          >
                            {entry.number}
                          </button>
                          <span className={styles.narrowOnly}>{entry.account.name}</span>
                          <span className={`${styles.narrowOnly} ${styles.typeLine}`}>
                            {entry.typeLabel}
                          </span>
                          <span
                            className={`${styles.narrowOnly} ${isNegative(entry.signedUsd) ? styles.negative : styles.positive}`}
                          >
                            {formatSignedUsd(entry.signedUsd)}
                          </span>
                        </span>
                      </td>
                      <td className={styles.wideOnly}>{entry.account.name}</td>
                      <td className={styles.wideOnly}>{entry.typeLabel}</td>
                      <td className={orderStyles.dateCell}>
                        <span className={styles.stack}>
                          <span>{formatDate(entry.transactionDate)}</span>
                          <span className={styles.narrowOnly}>
                            {formatMoney(entry.currency, entry.amount)}
                          </span>
                        </span>
                      </td>
                      <td className={`${styles.wideOnly} ${styles.numeric}`}>
                        {formatMoney(entry.currency, entry.amount)}
                      </td>
                      <td className={styles.desktopOnly}>
                        {rateShort(entry.currency, entry.unitsPerUsd)}
                      </td>
                      <td
                        className={`${styles.wideOnly} ${styles.numeric} ${isNegative(entry.signedUsd) ? styles.negative : styles.positive}`}
                      >
                        {formatSignedUsd(entry.signedUsd)}
                      </td>
                      <td className={styles.desktopOnly}>{entry.reference ?? '—'}</td>
                      <td>
                        <LedgerStatusBadge status={entry.status} />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </ScrollArea>
        {entries.total !== null && entries.total > 0 ? (
          <Pagination
            page={entries.page}
            pageSize={entries.pageSize}
            total={entries.total}
            noun="transactions"
            onPage={list.setPage}
            onPageSize={list.setPageSize}
          />
        ) : null}
      </section>

      {selectedId && !mobile ? (
        <div ref={detail.ref}>
          <EntryPreview
            entryId={selectedId}
            onClose={() => {
              write({ selected: null });
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

function useInvoicesOutstanding(): string | undefined {
  const canSee = useHasPermission('invoices.view');
  const query = useQuery({
    queryKey: ['/invoices', 'overview'],
    queryFn: ({ signal }) =>
      apiRequest('/invoices/overview', { schema: InvoiceOverviewSchema, signal }),
    enabled: canSee,
  });
  return canSee ? (query.data?.outstandingUsd ?? '') : undefined;
}

function SummaryCard({
  icon,
  title,
  caption,
  value,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly caption: string;
  readonly value: string | undefined;
}) {
  return (
    <section className={`panel ${styles.card}`} aria-label={title}>
      <span className={styles.cardIcon} aria-hidden="true">
        {icon}
      </span>
      <div className={styles.cardBody}>
        <h2 className={styles.cardTitle}>{title}</h2>
        <p className={styles.cardCaption}>{caption}</p>
        <p className={styles.cardValue}>{value ? formatUsd(value) : '—'}</p>
      </div>
    </section>
  );
}

/** The selected transaction under the list (approved workspace template). */
function EntryPreview({
  entryId,
  onClose,
}: {
  readonly entryId: string;
  readonly onClose: () => void;
}) {
  const entry = useLedgerEntry(entryId);
  if (entry.isPending) {
    return (
      <section className={`panel ${styles.preview}`} aria-busy="true">
        <p className="helper-text">Loading the transaction…</p>
      </section>
    );
  }
  if (entry.isError) {
    return (
      <section className={`panel ${styles.preview}`}>
        <Notice
          message={{
            tone: 'error',
            text: describeApiError(entry.error, 'The transaction could not be loaded'),
          }}
        />
      </section>
    );
  }
  return <EntryPreviewBody entry={entry.data} onClose={onClose} />;
}

function EntryPreviewBody({
  entry,
  onClose,
}: {
  readonly entry: LedgerEntryDetail;
  readonly onClose: () => void;
}) {
  const session = useSession();
  const canReverse = session.permissions.includes('finance.reverse');
  const ids = { title: useId(), summary: useId(), currency: useId(), effect: useId() };
  return (
    <section className={`panel ${styles.preview}`} aria-labelledby={ids.title}>
      <div className={styles.previewHeader}>
        <h2 id={ids.title}>{entry.number}</h2>
        <LedgerStatusBadge status={entry.status} />
        <p className={styles.previewMeta}>
          <UsersIcon size={22} />
          {entry.account.accountType === 'CUSTOMER' ? 'Customer' : 'Employee'} account:{' '}
          <Link
            href={`${LEDGER_ROUTE}?${entry.account.accountType === 'CUSTOMER' ? 'customerId' : 'employeeId'}=${entry.account.id}`}
          >
            {entry.account.name}
          </Link>
        </p>
        <button
          type="button"
          className={styles.closeButton}
          aria-label="Close the transaction summary"
          onClick={onClose}
        >
          <CloseIcon size={22} />
        </button>
      </div>
      <div className={styles.previewGrid}>
        <section aria-labelledby={ids.summary}>
          <h3 id={ids.summary} className={styles.blockTitle}>
            <FileIcon size={24} />
            Transaction summary
          </h3>
          <Pairs
            rows={[
              ['Type:', entry.typeLabel],
              ['Transaction date:', formatDate(entry.transactionDate)],
              entry.paymentMethod
                ? ['Payment method:', PAYMENT_METHOD_LABELS[entry.paymentMethod]]
                : null,
              entry.expenseScope ? ['Scope:', EXPENSE_SCOPE_LABELS[entry.expenseScope]] : null,
              entry.remarks
                ? [entry.kind === 'EXPENSE' ? 'Reason:' : 'Remarks:', entry.remarks]
                : null,
              entry.reference ? ['Reference:', entry.reference] : null,
            ]}
          />
        </section>
        <section aria-labelledby={ids.currency}>
          <h3 id={ids.currency} className={styles.blockTitle}>
            <CoinsIcon size={24} />
            Currency snapshot
          </h3>
          <Pairs
            rows={[
              ['Original amount:', formatMoney(entry.currency, entry.amount)],
              ['Exchange rate:', rateText(entry.currency, entry.unitsPerUsd)],
              ['Converted amount:', formatUsd(entry.amountUsd)],
              ['Rate snapshot:', 'Snapshot retained'],
            ]}
          />
        </section>
        <section aria-labelledby={ids.effect}>
          <h3 id={ids.effect} className={styles.blockTitle}>
            <LayersIcon size={24} />
            Balance effect
          </h3>
          <Pairs
            rows={[
              ['Before:', formatUsd(entry.balance.before)],
              [
                'Change:',
                <span
                  key="change"
                  className={isNegative(entry.signedUsd) ? styles.negative : styles.positive}
                >
                  {formatSignedUsd(entry.signedUsd)}
                </span>,
              ],
              ['After:', formatUsd(entry.balance.after)],
            ]}
          />
        </section>
      </div>
      <div className={styles.docStrip}>
        <div>
          <strong>Supporting document</strong>
          {entry.document ? (
            <a
              href={`/api/v1${LEDGER_PATH}/${entry.id}/document/content?disposition=inline`}
              target="_blank"
              rel="noopener"
            >
              <FileIcon size={20} />
              {entry.document.fileName}
            </a>
          ) : (
            <span className={styles.secondary}>
              {entry.automatic ? 'Posted from its source record' : 'None attached'}
            </span>
          )}
        </div>
        <div>
          <ClockIcon size={20} />
          <strong>Audit</strong>
          <span>
            Posted by {entry.postedBy.displayName}, {formatDateTime(entry.postedAt)}
          </span>
        </div>
      </div>
      <div className={styles.previewFooter}>
        <InfoNote>Financial records are immutable after posting.</InfoNote>
        <div className={styles.previewActions}>
          <Link href={`${LEDGER_ROUTE}/${entry.id}`} className="button button-secondary">
            <ExternalLinkIcon size={22} />
            View transaction
          </Link>
          {entry.document ? (
            <a
              href={`/api/v1${LEDGER_PATH}/${entry.id}/document/content`}
              className="button button-secondary"
            >
              <DownloadIcon size={22} />
              Download document
            </a>
          ) : null}
          {canReverse && entry.reversible ? (
            <Link
              href={`${LEDGER_ROUTE}/${entry.id}/reverse`}
              className={`button ${styles.dangerOutline}`}
            >
              <UndoIcon size={22} />
              Reverse transaction
            </Link>
          ) : null}
        </div>
      </div>
    </section>
  );
}
