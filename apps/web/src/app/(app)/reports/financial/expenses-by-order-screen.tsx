'use client';

import {
  type CreateReportExportRequest,
  ExpensesByOrderReportSchema,
  ORDER_EXPENSE_SOURCE_LABELS,
  OrderExpenseLinesSchema,
  SHIPMENT_TYPE_LABELS,
  SHIPMENT_TYPES,
} from '@lcs/contracts';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useId } from 'react';

import {
  ContainerIcon,
  ExternalLinkIcon,
  FileIcon,
  GridIcon,
  LayersIcon,
} from '../../../../components/icons';
import { DateRangeButton } from '../../../../components/records/filters/date-range-button';
import { Notice } from '../../../../components/records/notice';
import { Pagination } from '../../../../components/records/pagination';
import { useParamWriter } from '../../../../components/records/url-state';
import { useDetailReveal } from '../../../../components/records/use-detail-reveal';
import { useListState } from '../../../../components/records/use-list-state';
import { OrderStatusBadge } from '../../../../components/status-badge';
import { formatDate } from '../../../../lib/format';
import { useHasPermission } from '../../../../lib/session/session-provider';
import { Breadcrumb } from '../../finance/finance-parts';
import orderStyles from '../../orders/orders.module.css';
import {
  countOf,
  formatUsd,
  REPORT_ROUTES,
  REPORTS_API,
  share,
  shipmentText,
} from '../report-display';
import {
  compact,
  FilterSelect,
  OptionPicker,
  OutputButtons,
  OutputStatus,
  Pairs,
  ReportFooter,
  ReportHead,
  ReportsHeader,
  reportError,
  SearchField,
  StatCard,
  useParamValue,
  usePeriod,
  usePickedParam,
  useReport,
  useReportOutput,
} from '../report-parts';
import styles from '../reports.module.css';
import { ScrollArea } from '../../../../components/records/scroll-area';

const SORT_FIELDS = ['orderDate'] as const;
const BAR_COLORS = ['#1f62e8', '#0ea5e9', '#8b5cf6', '#f5b400', '#22a447'] as const;

/**
 * Reports › Financial reports › Expenses by order (client: "order-related
 * expenses, grouped by order"; ADR 0010): per order, everything charged to
 * its customer in the period, by source (order charges, operations, other
 * order expenses), with the selected order's lines below.
 */
export function ExpensesByOrderScreen() {
  const params = useSearchParams();
  const write = useParamWriter();
  const ids = { customer: useId(), agent: useId(), shipment: useId(), search: useId() };
  const list = useListState({ sort: 'orderDate', order: 'desc', sortFields: SORT_FIELDS });
  const period = usePeriod('month');
  const customer = usePickedParam('customerId');
  const agent = usePickedParam('agentId');
  const [shipmentType, setShipmentType] = useParamValue('shipmentType');
  const [search, setSearch] = useParamValue('search');
  const selectedId = params.get('selected');
  const detail = useDetailReveal(selectedId);

  const filters = compact({
    ...period.api,
    customerId: customer.id,
    agentId: agent.id,
    shipmentType,
    search,
  });
  const report = useReport(
    `${REPORTS_API}/expenses-by-order`,
    { ...filters, page: list.state.page, pageSize: list.state.pageSize },
    ExpensesByOrderReportSchema,
  );
  const output = useReportOutput();
  const request = {
    reportType: 'EXPENSES_BY_ORDER',
    parameters: filters,
  } as CreateReportExportRequest;
  const data = report.data;
  const rows = data?.rows.items ?? [];
  const largest = Math.max(1, ...rows.map((row) => Number(row.totalUsd)));

  return (
    <div className="page-container">
      <ReportsHeader title="Financial reports" />
      <Breadcrumb
        items={[
          { label: 'Reports', href: REPORT_ROUTES.overview },
          { label: 'Financial reports', href: REPORT_ROUTES.financial },
          { label: 'Expenses by order' },
        ]}
      />
      <ReportHead
        icon={<LayersIcon size={32} />}
        title="Expenses by order"
        description="Compare everything charged to customers by Bill of Lading and drill into each order."
        actions={<OutputButtons output={output} request={request} />}
      />
      <OutputStatus output={output} />

      <section className={`panel ${styles.filterBar}`} aria-label="Report filters">
        <div className={styles.filterField}>
          <span className="form-label">Date:</span>
          <DateRangeButton value={period.range} onChange={period.set} subject="Transaction date" />
        </div>
        <OptionPicker
          id={ids.customer}
          label="Customer:"
          kind="customers"
          placeholder="All customers"
          value={customer.id}
          selectedLabel={customer.label}
          onSelect={customer.set}
          onClear={() => {
            customer.set(null);
          }}
        />
        <OptionPicker
          id={ids.agent}
          label="Agent:"
          kind="agents"
          placeholder="All agents"
          value={agent.id}
          selectedLabel={agent.label}
          onSelect={agent.set}
          onClear={() => {
            agent.set(null);
          }}
        />
        <FilterSelect
          id={ids.shipment}
          label="Shipment type:"
          value={shipmentType}
          onChange={setShipmentType}
          anyLabel="All"
          options={SHIPMENT_TYPES.map((type) => ({
            value: type,
            label: SHIPMENT_TYPE_LABELS[type],
          }))}
        />
        <SearchField
          id={ids.search}
          label="Bill of Lading:"
          placeholder="Search B/L"
          value={search}
          onChange={setSearch}
        />
      </section>

      <Notice
        message={
          report.error
            ? { tone: 'error', text: reportError(report.error, 'The report could not be loaded') }
            : null
        }
      />

      <div className={styles.cards}>
        <StatCard
          icon={<LayersIcon size={28} />}
          label="Filtered expense total"
          value={data ? formatUsd(data.totals.totalUsd) : '—'}
        />
        <StatCard
          icon={<ContainerIcon size={28} />}
          label="Orders"
          value={data?.totals.orders ?? '—'}
        />
        <StatCard
          icon={<GridIcon size={28} />}
          label="Operations"
          value={data?.totals.operations ?? '—'}
        />
        <StatCard
          icon={<LayersIcon size={28} />}
          label="Average per order"
          value={data ? formatUsd(data.totals.averagePerOrderUsd) : '—'}
        />
      </div>

      <div className={styles.stack}>
        <section className={`panel ${orderStyles.tableCard}`} aria-label="Orders">
          <ScrollArea className={styles.tableScroll}>
            <table className={`data-table ${styles.compactTable}`} aria-busy={report.isFetching}>
              <thead>
                <tr>
                  <th scope="col" className={styles.radioCell}>
                    <span className="visually-hidden">Select</span>
                  </th>
                  <th scope="col">Order/B-L</th>
                  <th scope="col" className={styles.notMobile}>
                    Customer
                  </th>
                  <th scope="col" className={styles.desktopOnly}>
                    Order date
                  </th>
                  <th scope="col" className={styles.desktopOnly}>
                    Shipment
                  </th>
                  <th scope="col" className={`${styles.numeric} ${styles.notMobile}`}>
                    Operations
                  </th>
                  <th scope="col" className={`${styles.numeric} ${styles.notMobile}`}>
                    Order charges
                  </th>
                  <th scope="col" className={`${styles.numeric} ${styles.notMobile}`}>
                    Operations (USD)
                  </th>
                  <th scope="col" className={`${styles.numeric} ${styles.notMobile}`}>
                    Other
                  </th>
                  <th scope="col" className={styles.numeric}>
                    Total USD
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={10} className={orderStyles.emptyCell}>
                      {report.isFetching ? 'Loading…' : 'No order expenses in this period.'}
                    </td>
                  </tr>
                ) : (
                  rows.map((row) => {
                    const selected = row.order.id === selectedId;
                    const select = () => {
                      detail.reveal(row.order.id);
                      write({ selected: row.order.id });
                    };
                    return (
                      <tr
                        key={row.order.id}
                        className={`${orderStyles.clickableRow}${selected ? ' is-selected' : ''}`}
                        onClick={(event) => {
                          if ((event.target as Element).closest('a, input')) return;
                          select();
                        }}
                      >
                        <td className={styles.radioCell}>
                          <input
                            type="radio"
                            name="selected-order"
                            checked={selected}
                            aria-label={`Select order ${row.order.orderNumber}`}
                            onChange={select}
                          />
                        </td>
                        <td className={styles.nowrap}>
                          <strong>{row.order.orderNumber}</strong>
                        </td>
                        <td className={styles.notMobile}>{row.customer.name}</td>
                        <td className={`${styles.desktopOnly} ${orderStyles.dateCell}`}>
                          {formatDate(row.order.orderDate)}
                        </td>
                        <td className={styles.desktopOnly}>{shipmentText(row.progress)}</td>
                        <td className={`${styles.numeric} ${styles.notMobile}`}>
                          {row.operations}
                        </td>
                        <td className={`${styles.numeric} ${styles.notMobile}`}>
                          {formatUsd(row.orderChargesUsd)}
                        </td>
                        <td className={`${styles.numeric} ${styles.notMobile}`}>
                          {formatUsd(row.operationsUsd)}
                        </td>
                        <td className={`${styles.numeric} ${styles.notMobile}`}>
                          {formatUsd(row.otherUsd)}
                        </td>
                        <td className={styles.numeric}>
                          <strong>{formatUsd(row.totalUsd)}</strong>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </ScrollArea>
          {data && data.rows.total > 0 ? (
            <Pagination
              page={data.rows.page}
              pageSize={data.rows.pageSize}
              total={data.rows.total}
              noun="orders"
              onPage={list.setPage}
              onPageSize={list.setPageSize}
            />
          ) : null}
        </section>

        <section className={`panel ${styles.section}`} aria-labelledby="comparison-heading">
          <h2 id="comparison-heading" className={styles.sectionTitle}>
            <GridIcon size={26} />
            Order total comparison (visible orders)
          </h2>
          {rows.length === 0 ? (
            <p className={styles.empty}>No orders to compare.</p>
          ) : (
            <ul
              className={`${styles.hbars} ${styles.spaced}`}
              aria-label="Total expense per order (USD)"
            >
              {rows.map((row, index) => (
                <li key={row.order.id} className={styles.hbarRow}>
                  <span>{row.order.orderNumber}</span>
                  <span className={styles.hbar}>
                    <span
                      className={styles.hbarFill}
                      style={{
                        width: `${String(Math.max(share(Number(row.totalUsd), largest) * 0.7, 1))}%`,
                        background: BAR_COLORS[index % BAR_COLORS.length],
                      }}
                      aria-hidden="true"
                    />
                    {formatUsd(row.totalUsd)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {selectedId ? (
        <div ref={detail.ref}>
          <SelectedOrder orderId={selectedId} period={period.api} />
        </div>
      ) : null}

      <ReportFooter>
        {data
          ? `PDF total: ${formatUsd(data.totals.totalUsd)} (matches the exact filtered dataset; ${countOf(data.totals.orders, 'order', 'orders')}, ${countOf(data.totals.operations, 'operation', 'operations')}). Order charges, operations with corrections and order-related customer expenses, net of reversals.`
          : 'PDF totals match the exact filtered dataset.'}
      </ReportFooter>
    </div>
  );
}

function SelectedOrder({
  orderId,
  period,
}: {
  readonly orderId: string;
  readonly period: { readonly from: string | undefined; readonly to: string | undefined };
}) {
  const canViewOrders = useHasPermission('orders.view');
  const canOpenInvoiceStyle = useHasPermission('reports.customer-operation');
  const lines = useReport(
    `${REPORTS_API}/expenses-by-order/${orderId}`,
    { from: period.from, to: period.to },
    OrderExpenseLinesSchema,
  );
  const data = lines.data;
  if (lines.error) {
    return (
      <Notice
        message={{ tone: 'error', text: reportError(lines.error, 'The order could not be loaded') }}
      />
    );
  }
  if (!data) return <p className={styles.empty}>Loading the order…</p>;
  return (
    <div className={`${styles.splitThree} ${styles.spaced}`}>
      <section className={`panel ${styles.section}`} aria-label="Selected order">
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>
            <ContainerIcon size={26} />
            {data.order.orderNumber}
          </h2>
          <span className="status status-completed">Selected order</span>
        </div>
        <Pairs
          rows={[
            ['Customer:', data.customer.name],
            ['Operations:', String(data.order.operations)],
            ['Order date:', formatDate(data.order.orderDate)],
            ['Shipment:', shipmentText(data.order.progress)],
            ['Status:', <OrderStatusBadge key="status" status={data.order.status} />],
          ]}
        />
      </section>
      <section className={`panel ${styles.section}`} aria-labelledby="lines-heading">
        <h2 id="lines-heading" className={styles.sectionTitle}>
          <LayersIcon size={26} />
          Order operations &amp; expenses
        </h2>
        <table className={`data-table ${styles.compactTable} ${styles.spaced}`}>
          <thead>
            <tr>
              <th scope="col">Reference</th>
              <th scope="col">Expense type</th>
              <th scope="col" className={styles.numeric}>
                USD amount
              </th>
              <th scope="col">Attachment</th>
            </tr>
          </thead>
          <tbody>
            {data.lines.length === 0 ? (
              <tr>
                <td colSpan={4} className={orderStyles.emptyCell}>
                  No expenses in this period.
                </td>
              </tr>
            ) : (
              data.lines.map((line) => (
                <tr key={`${line.source}-${line.reference}-${line.referenceId ?? ''}`}>
                  <td>
                    {line.reference}
                    <br />
                    <span className={styles.muted}>{ORDER_EXPENSE_SOURCE_LABELS[line.source]}</span>
                  </td>
                  <td>{line.expenseType ?? line.description}</td>
                  <td className={styles.numeric}>{formatUsd(line.amountUsd)}</td>
                  <td>
                    {line.source === 'ORDER_CHARGE' ? (
                      <span className={styles.muted}>—</span>
                    ) : line.invoiceAttached ? (
                      <span className="status status-completed">Attached</span>
                    ) : (
                      <span className="status status-warning">None</span>
                    )}
                  </td>
                </tr>
              ))
            )}
            <tr className={styles.totalRow}>
              <td colSpan={2}>Order expense total:</td>
              <td className={styles.numeric}>{formatUsd(data.totalUsd)}</td>
              <td />
            </tr>
          </tbody>
        </table>
      </section>
      <section className={`panel ${styles.section}`} aria-label="Order actions">
        <p className={styles.authorized}>
          <FileIcon size={22} />
          Attachments: {data.attachments}
        </p>
        <div className={styles.asideActions}>
          {canViewOrders ? (
            <Link href={`/orders/${data.order.id}`} className="button button-secondary">
              <ContainerIcon size={20} />
              View order
            </Link>
          ) : null}
          {canOpenInvoiceStyle ? (
            <Link
              href={`${REPORT_ROUTES.expensesByOrder}/${data.order.id}`}
              className="button button-secondary"
            >
              <ExternalLinkIcon size={20} />
              Invoice-style report
            </Link>
          ) : null}
        </div>
      </section>
    </div>
  );
}
