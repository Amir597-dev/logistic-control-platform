'use client';

import {
  type CreateReportExportRequest,
  OPERATION_TYPE_LABELS,
  OPERATION_TYPES,
  type OperationExpenseRow,
  OperationExpenseReportSchema,
} from '@lcs/contracts';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useId } from 'react';

import {
  CheckCircleIcon,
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
import { formatDate } from '../../../../lib/format';
import { useHasPermission } from '../../../../lib/session/session-provider';
import { Breadcrumb } from '../../finance/finance-parts';
import orderStyles from '../../orders/orders.module.css';
import { countOf, formatMoney, formatUsd, REPORT_ROUTES, REPORTS_API } from '../report-display';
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

const SORT_FIELDS = ['operationDate'] as const;

/**
 * Reports › Financial reports › Operation expense report (client "Operation
 * Expense"; approved templates): every operation of the period with its
 * order, File Number, Paid-by employee, expense type, DJF amount, USD amount
 * (corrections included) and Invoice Attachment. Choosing a row shows its
 * order's operations and opens the invoice-style customer operation report.
 */
export function OperationExpensesScreen() {
  const params = useSearchParams();
  const write = useParamWriter();
  const ids = {
    customer: useId(),
    order: useId(),
    type: useId(),
    expenseType: useId(),
    search: useId(),
  };
  const list = useListState({ sort: 'operationDate', order: 'desc', sortFields: SORT_FIELDS });
  const period = usePeriod('month');
  const customer = usePickedParam('customerId');
  const order = usePickedParam('orderId');
  const expenseType = usePickedParam('expenseTypeId');
  const [operationType, setOperationType] = useParamValue('operationType');
  const [search, setSearch] = useParamValue('search');
  const selectedOrderId = params.get('selected');
  const detail = useDetailReveal(selectedOrderId);

  const filters = compact({
    ...period.api,
    customerId: customer.id,
    orderId: order.id,
    operationType,
    expenseTypeId: expenseType.id,
    search,
  });
  const report = useReport(
    `${REPORTS_API}/operation-expenses`,
    { ...filters, page: list.state.page, pageSize: list.state.pageSize },
    OperationExpenseReportSchema,
  );
  const output = useReportOutput();
  const request = {
    reportType: 'OPERATION_EXPENSES',
    parameters: filters,
  } as CreateReportExportRequest;
  const data = report.data;
  const rows = data?.rows.items ?? [];

  return (
    <div className="page-container">
      <ReportsHeader title="Financial reports" />
      <Breadcrumb
        items={[
          { label: 'Reports', href: REPORT_ROUTES.overview },
          { label: 'Financial reports', href: REPORT_ROUTES.financial },
          { label: 'Operation expense report' },
        ]}
      />
      <ReportHead
        icon={<LayersIcon size={32} />}
        title="Operation expense report"
        description="Review operational costs with order, operation, employee and document evidence."
        actions={<OutputButtons output={output} request={request} />}
      />
      <OutputStatus output={output} />

      <section className={`panel ${styles.filterBar}`} aria-label="Report filters">
        <div className={styles.filterField}>
          <span className="form-label">Date:</span>
          <DateRangeButton value={period.range} onChange={period.set} subject="Operation date" />
        </div>
        <OptionPicker
          id={ids.customer}
          label="Customer:"
          kind="customers"
          placeholder="All customers"
          value={customer.id}
          selectedLabel={customer.label}
          onSelect={(option) => {
            customer.set(option);
            order.set(null);
          }}
          onClear={() => {
            customer.set(null);
          }}
        />
        <OptionPicker
          id={ids.order}
          label="Order:"
          kind="orders"
          placeholder="All orders"
          params={customer.id ? { customerId: customer.id } : undefined}
          value={order.id}
          selectedLabel={order.label}
          onSelect={order.set}
          onClear={() => {
            order.set(null);
          }}
        />
        <FilterSelect
          id={ids.type}
          label="Operation type:"
          value={operationType}
          onChange={setOperationType}
          anyLabel="All"
          options={OPERATION_TYPES.map((type) => ({
            value: type,
            label: OPERATION_TYPE_LABELS[type],
          }))}
        />
        <OptionPicker
          id={ids.expenseType}
          label="Expense type:"
          kind="expense-types"
          placeholder="All"
          value={expenseType.id}
          selectedLabel={expenseType.label}
          onSelect={expenseType.set}
          onClear={() => {
            expenseType.set(null);
          }}
        />
        <SearchField
          id={ids.search}
          label="File number:"
          placeholder="Search file number…"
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
          label="Total operation expenses"
          value={data ? formatUsd(data.totals.totalUsd) : '—'}
        />
        <StatCard
          icon={<ContainerIcon size={28} />}
          label="Orders with expenses"
          value={data?.totals.orders ?? '—'}
        />
        <StatCard
          icon={<GridIcon size={28} />}
          label="Operations"
          value={data?.totals.operations ?? '—'}
        />
        <StatCard
          icon={<FileIcon size={28} />}
          label="Invoice attachments"
          value={data?.totals.invoiceAttachments ?? '—'}
        />
      </div>

      <div className={styles.stack}>
        <section className={`panel ${orderStyles.tableCard}`} aria-label="Operations">
          <ScrollArea className={styles.tableScroll}>
            <table className={`data-table ${styles.compactTable}`} aria-busy={report.isFetching}>
              <thead>
                <tr>
                  <th scope="col" className={styles.radioCell}>
                    <span className="visually-hidden">Select order</span>
                  </th>
                  <th scope="col">Date</th>
                  <th scope="col">Order / B-L</th>
                  <th scope="col">File No.</th>
                  <th scope="col" className={styles.notMobile}>
                    Customer
                  </th>
                  <th scope="col" className={styles.desktopOnly}>
                    Responsible employee
                  </th>
                  <th scope="col" className={styles.notMobile}>
                    Expense type
                  </th>
                  <th scope="col" className={`${styles.numeric} ${styles.desktopOnly}`}>
                    Original amount
                  </th>
                  <th scope="col" className={styles.numeric}>
                    USD amount
                  </th>
                  <th scope="col" className={styles.notMobile}>
                    Attachment
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={10} className={orderStyles.emptyCell}>
                      {report.isFetching ? 'Loading…' : 'No operations match these filters.'}
                    </td>
                  </tr>
                ) : (
                  rows.map((row) => (
                    <OperationRow
                      key={row.operationId}
                      row={row}
                      selected={row.order.id === selectedOrderId}
                      onSelect={() => {
                        detail.reveal(row.order.id);
                        write({ selected: row.order.id });
                      }}
                    />
                  ))
                )}
              </tbody>
            </table>
          </ScrollArea>
          {data && data.rows.total > 0 ? (
            <Pagination
              page={data.rows.page}
              pageSize={data.rows.pageSize}
              total={data.rows.total}
              noun="operations"
              onPage={list.setPage}
              onPageSize={list.setPageSize}
            />
          ) : null}
        </section>

        <div ref={detail.ref}>
          <SelectedOrderPanel orderId={selectedOrderId} filters={filters} />
        </div>
      </div>

      <ReportFooter>
        {data
          ? `PDF total: ${formatUsd(data.totals.totalUsd)} (matches the exact filtered dataset; ${countOf(data.totals.operations, 'operation', 'operations')}, ${countOf(data.totals.orders, 'order', 'orders')}). Amounts are the operations' current versions.`
          : 'PDF totals match the exact filtered dataset.'}
      </ReportFooter>
    </div>
  );
}

function OperationRow({
  row,
  selected,
  onSelect,
}: {
  readonly row: OperationExpenseRow;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  const canViewOperations = useHasPermission('operations.view');
  return (
    <tr
      className={`${orderStyles.clickableRow}${selected ? ' is-selected' : ''}`}
      onClick={(event) => {
        if ((event.target as Element).closest('a, input')) return;
        onSelect();
      }}
    >
      <td className={styles.radioCell}>
        <input
          type="radio"
          name="selected-order"
          checked={selected}
          aria-label={`Select order ${row.order.orderNumber}`}
          onChange={onSelect}
        />
      </td>
      <td className={orderStyles.dateCell}>{formatDate(row.operationDate)}</td>
      <td className={styles.nowrap}>{row.order.orderNumber}</td>
      <td className={styles.nowrap}>
        {canViewOperations ? (
          <Link href={`/operations/${row.operationId}`} className={styles.rowLink}>
            {row.fileNumber}
          </Link>
        ) : (
          row.fileNumber
        )}
      </td>
      <td className={styles.notMobile}>{row.customer.name}</td>
      <td className={styles.desktopOnly}>{row.employee.name}</td>
      <td className={styles.notMobile}>
        {row.expenseType.name}
        <br />
        <span className={styles.muted}>{OPERATION_TYPE_LABELS[row.operationType]}</span>
      </td>
      <td className={`${styles.numeric} ${styles.desktopOnly}`}>
        {formatMoney('DJF', row.amountDjf)}
      </td>
      <td className={styles.numeric}>
        <strong>{formatUsd(row.amountUsd)}</strong>
      </td>
      <td className={styles.notMobile}>
        {row.invoiceAttachment ? (
          <span className="status status-completed">
            <CheckCircleIcon size={14} /> Attached
          </span>
        ) : (
          <span className="status status-danger">Missing</span>
        )}
      </td>
    </tr>
  );
}

function SelectedOrderPanel({
  orderId,
  filters,
}: {
  readonly orderId: string | null;
  readonly filters: Readonly<Record<string, string | undefined>>;
}) {
  const canViewOrders = useHasPermission('orders.view');
  const canOpenInvoiceStyle = useHasPermission('reports.customer-operation');
  const report = useReport(
    `${REPORTS_API}/operation-expenses`,
    { ...filters, orderId: orderId ?? undefined, page: 1, pageSize: 100 },
    OperationExpenseReportSchema,
    orderId !== null,
  );
  if (!orderId) {
    return (
      <section className={`panel ${styles.section}`} aria-label="Selected order">
        <p className={styles.empty}>Select an operation to see its order&apos;s operations.</p>
      </section>
    );
  }
  const rows = report.data?.rows.items ?? [];
  const first = rows[0];
  const employees = [...new Set(rows.map((row) => row.employee.name))].join(', ');
  return (
    <section
      className={`panel ${styles.section}`}
      aria-label="Selected order"
      aria-busy={report.isFetching}
    >
      <div className={styles.sectionHeader}>
        <h2 className={styles.sectionTitle}>
          <ContainerIcon size={26} />
          {first?.order.orderNumber ?? 'Order'}
        </h2>
        <span className="status status-completed">Selected order</span>
      </div>
      {first ? (
        <>
          <Pairs
            rows={[
              ['Customer:', first.customer.name],
              ['Responsible employee:', employees],
              ['Operation count:', String(rows.length)],
            ]}
          />
          <h3 className={styles.subheading}>Order operations &amp; expenses</h3>
          <table className={`data-table ${styles.compactTable}`}>
            <thead>
              <tr>
                <th scope="col">File No.</th>
                <th scope="col">Expense type</th>
                <th scope="col" className={styles.numeric}>
                  USD amount
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.operationId}>
                  <td>{row.fileNumber}</td>
                  <td>{row.expenseType.name}</td>
                  <td className={styles.numeric}>{formatUsd(row.amountUsd)}</td>
                </tr>
              ))}
              <tr className={styles.totalRow}>
                <td colSpan={2}>Order expense total:</td>
                <td className={styles.numeric}>{formatUsd(report.data?.totals.totalUsd ?? '0')}</td>
              </tr>
            </tbody>
          </table>
        </>
      ) : (
        <p className={styles.empty}>
          {report.isFetching ? 'Loading…' : 'No operations in the filters.'}
        </p>
      )}
      <div className={styles.asideActions}>
        {canViewOrders ? (
          <Link href={`/orders/${orderId}`} className="button button-secondary">
            <ContainerIcon size={20} />
            View order
          </Link>
        ) : null}
        {canOpenInvoiceStyle ? (
          <Link
            href={`${REPORT_ROUTES.expensesByOrder}/${orderId}`}
            className="button button-secondary"
          >
            <ExternalLinkIcon size={20} />
            View invoice-style report
          </Link>
        ) : null}
      </div>
    </section>
  );
}
