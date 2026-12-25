'use client';

import {
  INVOICE_LINE_SOURCE_LABELS,
  INVOICE_STATUS_LABELS,
  INVOICE_STATUSES,
  type InvoiceDetail,
  InvoiceOverviewSchema,
  type InvoiceSummary,
  InvoiceSummarySchema,
} from '@lcs/contracts';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type ReactNode, useId, useMemo } from 'react';

import {
  CalendarIcon,
  ChevronDownIcon,
  CloseIcon,
  CoinsIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileIcon,
  LayersIcon,
  PlusIcon,
  SortIcon,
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
import { formatDate } from '../../../lib/format';
import { useHasPermission } from '../../../lib/session/session-provider';
import orderStyles from '../orders/orders.module.css';
import styles from './finance.module.css';
import {
  formatUsd,
  INVOICES_PATH,
  INVOICES_ROUTE,
  monthLabel,
  paidPercent,
} from './finance-display';
import {
  FinanceHeader,
  InvoiceStatusBadge,
  Pairs,
  useInvoice,
  useInvoicePdf,
} from './finance-parts';
import { ScrollArea } from '../../../components/records/scroll-area';

const SORT_OPTIONS = [
  { value: 'issueDate:desc', field: 'Issue date', direction: 'newest' },
  { value: 'issueDate:asc', field: 'Issue date', direction: 'oldest' },
  { value: 'number:desc', field: 'Invoice', direction: 'newest' },
  { value: 'totalUsd:desc', field: 'Total', direction: 'largest' },
] as const;
const SORT_FIELDS = ['issueDate', 'number', 'totalUsd'] as const;

/** Finance › Invoices (approved "Invoice workspace" templates; no drafts, ADR 0009). */
export function InvoicesScreen() {
  const params = useSearchParams();
  const router = useRouter();
  const write = useParamWriter();
  const mobile = useIsMobile();
  const canManage = useHasPermission('invoices.manage');
  const ids = { heading: useId(), sort: useId() };
  const list = useListState({ sort: 'issueDate', order: 'desc', sortFields: SORT_FIELDS });
  const selectedId = params.get('selected');
  const detail = useDetailReveal(selectedId);
  const customerId = params.get('customerId');
  const range = parseDayRange(params.get('from'), params.get('to'));

  const filterFields = useMemo<readonly FilterField[]>(
    () => [
      {
        kind: 'multi',
        name: 'status',
        label: 'Status',
        allLabel: 'All statuses',
        options: INVOICE_STATUSES.map((status) => ({
          value: status,
          label: INVOICE_STATUS_LABELS[status],
        })),
      },
    ],
    [],
  );
  const filters = useFilters(filterFields);

  const overview = useQuery({
    queryKey: [INVOICES_PATH, 'overview'],
    queryFn: ({ signal }) =>
      apiRequest(`${INVOICES_PATH}/overview`, { schema: InvoiceOverviewSchema, signal }),
  });

  const invoices = useRecordList<InvoiceSummary>({
    path: INVOICES_PATH,
    schema: InvoiceSummarySchema,
    params: {
      search: list.state.search || undefined,
      status: filters.values.status || undefined,
      customerId: customerId ?? undefined,
      from: range?.from,
      to: range ? addDays(range.to, 1) : undefined,
      sort: list.state.sort,
      order: list.state.order,
    },
    page: list.state.page,
    pageSize: list.state.pageSize,
    loadMore: false,
  });

  const select = (invoice: InvoiceSummary) => {
    if (mobile) router.push(`${INVOICES_ROUTE}/${invoice.id}`);
    else {
      detail.reveal(invoice.id);
      write({ selected: invoice.id });
    }
  };
  const sortOption =
    SORT_OPTIONS.find((option) => option.value === `${list.state.sort}:${list.state.order}`) ??
    SORT_OPTIONS[0];

  return (
    <div className="page-container">
      <FinanceHeader
        title="Internal invoices"
        subtitle="Create, issue, collect and reconcile internal invoices"
        actions={
          canManage ? (
            <Link href={`${INVOICES_ROUTE}/new`} className="button button-primary">
              <PlusIcon size={22} />
              New invoice
            </Link>
          ) : null
        }
      />

      <div className={styles.cards}>
        <Card
          icon={<FileIcon size={26} />}
          title="Issued"
          caption={`${String(overview.data?.issuedCount ?? 0)} invoices not cancelled`}
          value={overview.data ? formatUsd(overview.data.issuedTotalUsd) : '—'}
        />
        <Card
          icon={<LayersIcon size={26} />}
          title="Outstanding"
          caption={`${String(overview.data?.outstandingCount ?? 0)} invoices awaiting payment`}
          value={overview.data ? formatUsd(overview.data.outstandingUsd) : '—'}
        />
        <Card
          icon={<CoinsIcon size={26} />}
          title="Paid this month"
          caption={overview.data ? monthLabel(overview.data.month) : 'Payments received'}
          value={overview.data ? formatUsd(overview.data.paidThisMonthUsd) : '—'}
        />
      </div>

      {customerId ? (
        <p className={styles.filterNote}>
          <UsersIcon size={20} />
          Showing the invoices of one customer.
          <button
            type="button"
            className={orderStyles.linkButton}
            onClick={() => {
              write({ customerId: null, selected: null, page: null });
            }}
          >
            Show all invoices
          </button>
        </p>
      ) : null}

      <div className={orderStyles.toolbarRow}>
        <ListToolbar
          search={list.state.search}
          onSearch={list.setSearch}
          searchLabel="Search invoice, customer or B/L"
          filters={filters}
          filterTitle="Filter invoices"
          trailing={
            <div className={orderStyles.toolbarTrailing}>
              <DateRangeButton
                value={range}
                subject="Issue"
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
                  Sort invoices
                </label>
                <select
                  id={ids.sort}
                  className={orderStyles.sortSelect}
                  value={sortOption.value}
                  onChange={(event) => {
                    const [sort = 'issueDate', direction = 'desc'] = event.target.value.split(':');
                    const isDefault = sort === 'issueDate' && direction === 'desc';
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
          {invoices.total === null
            ? ''
            : `${String(invoices.total)} ${invoices.total === 1 ? 'invoice' : 'invoices'}`}
        </p>
      </div>

      <Notice
        message={
          invoices.error
            ? {
                tone: 'error',
                text: describeApiError(invoices.error, 'The invoices could not be loaded'),
              }
            : null
        }
      />

      <section className={`panel ${orderStyles.tableCard}`} aria-labelledby={ids.heading}>
        <h2 id={ids.heading} className="visually-hidden">
          Invoices
        </h2>
        <ScrollArea className={styles.tableScroll}>
          <table className={`data-table ${styles.ledgerTable}`} aria-busy={invoices.fetching}>
            <thead>
              <tr>
                <th scope="col">Invoice</th>
                <th scope="col">Customer</th>
                <th scope="col" className={styles.wideOnly}>
                  Issue date
                </th>
                <th scope="col" className={styles.numeric}>
                  Total
                </th>
                <th scope="col" className={`${styles.desktopOnly} ${styles.numeric}`}>
                  Paid
                </th>
                <th scope="col" className={`${styles.wideOnly} ${styles.numeric}`}>
                  Balance
                </th>
                <th scope="col">Status</th>
                <th scope="col" className={styles.desktopOnly}>
                  PDF
                </th>
              </tr>
            </thead>
            <tbody>
              {invoices.items.length === 0 ? (
                <tr>
                  <td colSpan={8} className={orderStyles.emptyCell}>
                    {invoices.fetching
                      ? 'Loading…'
                      : list.state.search || filters.count > 0 || range
                        ? 'No invoice matches these filters.'
                        : 'No invoices yet.'}
                  </td>
                </tr>
              ) : (
                invoices.items.map((invoice) => {
                  const selected = invoice.id === selectedId;
                  return (
                    <tr
                      key={invoice.id}
                      className={`${orderStyles.clickableRow}${selected ? ' is-selected' : ''}`}
                      onClick={(event) => {
                        if ((event.target as Element).closest('a, button')) return;
                        select(invoice);
                      }}
                    >
                      <td>
                        <button
                          type="button"
                          className={styles.numberButton}
                          aria-current={selected ? 'true' : undefined}
                          onClick={() => {
                            select(invoice);
                          }}
                        >
                          {invoice.number}
                        </button>
                      </td>
                      <td>
                        <span className={styles.stack}>
                          <span>{invoice.customer.companyName}</span>
                          <span className={`${styles.secondary} ${styles.narrowOnly}`}>
                            {formatDate(invoice.issueDate)}
                          </span>
                        </span>
                      </td>
                      <td className={`${styles.wideOnly} ${orderStyles.dateCell}`}>
                        {formatDate(invoice.issueDate)}
                      </td>
                      <td className={styles.numeric}>{formatUsd(invoice.totalUsd)}</td>
                      <td className={`${styles.desktopOnly} ${styles.numeric}`}>
                        {formatUsd(invoice.paidUsd)}
                      </td>
                      <td className={`${styles.wideOnly} ${styles.numeric}`}>
                        {formatUsd(invoice.outstandingUsd)}
                      </td>
                      <td>
                        <InvoiceStatusBadge status={invoice.status} />
                      </td>
                      <td className={styles.desktopOnly}>
                        <span className={styles.pdfReady}>
                          <FileIcon size={18} />
                          Ready
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </ScrollArea>
        {invoices.total !== null && invoices.total > 0 ? (
          <Pagination
            page={invoices.page}
            pageSize={invoices.pageSize}
            total={invoices.total}
            noun="invoices"
            onPage={list.setPage}
            onPageSize={list.setPageSize}
          />
        ) : null}
      </section>

      {selectedId && !mobile ? (
        <div ref={detail.ref}>
          <InvoicePreview
            invoiceId={selectedId}
            onClose={() => {
              write({ selected: null });
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

function Card({
  icon,
  title,
  caption,
  value,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly caption: string;
  readonly value: string;
}) {
  return (
    <section className={`panel ${styles.card}`} aria-label={title}>
      <span className={styles.cardIcon} aria-hidden="true">
        {icon}
      </span>
      <div className={styles.cardBody}>
        <h2 className={styles.cardTitle}>{title}</h2>
        <p className={styles.cardCaption}>{caption}</p>
        <p className={styles.cardValue}>{value}</p>
      </div>
    </section>
  );
}

function InvoicePreview({
  invoiceId,
  onClose,
}: {
  readonly invoiceId: string;
  readonly onClose: () => void;
}) {
  const invoice = useInvoice(invoiceId);
  if (invoice.isPending) {
    return (
      <section className={`panel ${styles.preview}`} aria-busy="true">
        <p className="helper-text">Loading the invoice…</p>
      </section>
    );
  }
  if (invoice.isError) {
    return (
      <section className={`panel ${styles.preview}`}>
        <Notice
          message={{
            tone: 'error',
            text: describeApiError(invoice.error, 'The invoice could not be loaded'),
          }}
        />
      </section>
    );
  }
  return <InvoicePreviewBody invoice={invoice.data} onClose={onClose} />;
}

function InvoicePreviewBody({
  invoice,
  onClose,
}: {
  readonly invoice: InvoiceDetail;
  readonly onClose: () => void;
}) {
  const canPay = useHasPermission('invoices.pay');
  const pdf = useInvoicePdf(invoice);
  const ids = { title: useId(), details: useId(), cost: useId(), progress: useId() };
  const percent = paidPercent(invoice.totalUsd, invoice.paidUsd);
  const open = invoice.status === 'ISSUED' || invoice.status === 'PARTIALLY_PAID';
  return (
    <section className={`panel ${styles.preview}`} aria-labelledby={ids.title}>
      <div className={styles.previewHeader}>
        <h2 id={ids.title}>{invoice.number}</h2>
        <InvoiceStatusBadge status={invoice.status} />
        <p className={styles.previewMeta}>
          <UsersIcon size={22} />
          Customer: <strong>{invoice.customer.companyName}</strong>
        </p>
        {invoice.order ? (
          <p className={styles.previewMeta}>
            <CalendarIcon size={22} />
            Order: <Link href={`/orders/${invoice.order.id}`}>{invoice.order.orderNumber}</Link>
          </p>
        ) : null}
        <button
          type="button"
          className={styles.closeButton}
          aria-label="Close the invoice summary"
          onClick={onClose}
        >
          <CloseIcon size={22} />
        </button>
      </div>
      <div className={styles.previewGrid}>
        <section aria-labelledby={ids.details}>
          <h3 id={ids.details} className={styles.blockTitle}>
            <FileIcon size={24} />
            Invoice details
          </h3>
          <Pairs
            rows={[
              ['Customer:', invoice.customer.companyName],
              ['Order:', invoice.order?.orderNumber ?? '—'],
              ['Issue date:', formatDate(invoice.issueDate)],
              ['Total amount:', formatUsd(invoice.totalUsd)],
              ['Status:', <InvoiceStatusBadge key="s" status={invoice.status} />],
            ]}
          />
        </section>
        <section aria-labelledby={ids.cost}>
          <h3 id={ids.cost} className={styles.blockTitle}>
            <LayersIcon size={24} />
            Cost summary
          </h3>
          <Pairs
            rows={invoice.costSummary.map(
              (item) =>
                [`${INVOICE_LINE_SOURCE_LABELS[item.source]}:`, formatUsd(item.amountUsd)] as const,
            )}
          />
          <p className={styles.totalBand}>
            <span>Total:</span>
            <strong>{formatUsd(invoice.totalUsd)}</strong>
          </p>
        </section>
        <section aria-labelledby={ids.progress}>
          <h3 id={ids.progress} className={styles.blockTitle}>
            <CoinsIcon size={24} />
            Payment progress
          </h3>
          <p className={styles.progressText}>
            <span>
              {formatUsd(invoice.paidUsd)} of {formatUsd(invoice.totalUsd)} paid
            </span>
            <span>{percent}%</span>
          </p>
          <div
            className={styles.progressBar}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Number(percent)}
            aria-label="Paid share"
          >
            <span style={{ width: `${percent}%` }} />
          </div>
          <p className={styles.outstandingBand}>
            <span>{invoice.creditUsd !== '0.0000' ? 'Credit to customer:' : 'Outstanding:'}</span>
            <strong>
              {formatUsd(
                invoice.creditUsd !== '0.0000' ? invoice.creditUsd : invoice.outstandingUsd,
              )}
            </strong>
          </p>
        </section>
      </div>
      {pdf.isError ? (
        <Notice
          message={{ tone: 'error', text: describeApiError(pdf.error, 'The PDF was not created') }}
        />
      ) : null}
      <div className={styles.previewActions}>
        <Link href={`${INVOICES_ROUTE}/${invoice.id}`} className="button button-secondary">
          <ExternalLinkIcon size={22} />
          View invoice
        </Link>
        <button
          type="button"
          className="button button-secondary"
          disabled={pdf.isPending}
          onClick={() => {
            pdf.mutate('download');
          }}
        >
          <DownloadIcon size={22} />
          {pdf.isPending ? 'Preparing…' : 'Download PDF'}
        </button>
        {canPay && open ? (
          <Link href={`${INVOICES_ROUTE}/${invoice.id}?pay=1`} className="button button-primary">
            <CoinsIcon size={22} />
            Record payment
          </Link>
        ) : null}
      </div>
    </section>
  );
}
