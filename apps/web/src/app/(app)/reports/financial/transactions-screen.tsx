'use client';

import {
  type CreateReportExportRequest,
  CURRENCIES,
  CURRENCY_LABELS,
  EMPLOYEE_TRANSACTION_GROUPS,
  PAYMENT_METHOD_LABELS,
  TRANSACTION_GROUP_LABELS,
  TRANSACTION_GROUPS,
  type TransactionGroup,
  type TransactionReport,
  type TransactionReportRow,
  TransactionReportSchema,
} from '@lcs/contracts';
import Link from 'next/link';
import { Fragment, type ReactNode, useId, useState } from 'react';

import {
  ChevronDownIcon,
  CoinsIcon,
  ExternalLinkIcon,
  FileIcon,
  LayersIcon,
  MinusIcon,
  PlusIcon,
  ShieldCheckIcon,
  UsersIcon,
} from '../../../../components/icons';
import { DateRangeButton } from '../../../../components/records/filters/date-range-button';
import { Notice } from '../../../../components/records/notice';
import { Pagination } from '../../../../components/records/pagination';
import { useListState } from '../../../../components/records/use-list-state';
import { formatDate, rateText } from '../../../../lib/format';
import { useHasPermission } from '../../../../lib/session/session-provider';
import { Breadcrumb } from '../../finance/finance-parts';
import orderStyles from '../../orders/orders.module.css';
import {
  formatCents,
  formatMoney,
  formatSignedUsd,
  formatUsd,
  isNegative,
  REPORT_ROUTES,
  REPORTS_API,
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
  StatCard,
  useParamValue,
  usePeriod,
  usePickedParam,
  useReport,
  useReportOutput,
} from '../report-parts';
import styles from '../reports.module.css';
import { ScrollArea } from '../../../../components/records/scroll-area';

type AccountType = 'CUSTOMER' | 'EMPLOYEE';

const COPY: Readonly<
  Record<
    AccountType,
    {
      readonly title: string;
      readonly crumb: string;
      readonly description: string;
      readonly account: string;
      readonly pick: string;
      readonly param: 'customerId' | 'employeeId';
      readonly kind: 'customers' | 'employees';
      readonly reportType: 'CUSTOMER_TRANSACTIONS' | 'EMPLOYEE_TRANSACTIONS';
      readonly path: string;
    }
  >
> = {
  CUSTOMER: {
    title: 'Customer transaction report',
    crumb: 'Customer transactions',
    description:
      'Deposits, payments, order-related expenses and other expenses with a reconciled balance.',
    account: 'Customer',
    pick: 'Choose a customer to see the report.',
    param: 'customerId',
    kind: 'customers',
    reportType: 'CUSTOMER_TRANSACTIONS',
    path: `${REPORTS_API}/customer-transactions`,
  },
  EMPLOYEE: {
    title: 'Employee transaction report',
    crumb: 'Employee transactions',
    description: 'Deposits, order-related expenses and other expenses with a reconciled balance.',
    account: 'Employee',
    pick: 'Choose an employee to see the report.',
    param: 'employeeId',
    kind: 'employees',
    reportType: 'EMPLOYEE_TRANSACTIONS',
    path: `${REPORTS_API}/employee-transactions`,
  },
};

const SORT_FIELDS = ['transactionDate'] as const;

export function CustomerTransactionsScreen() {
  return <TransactionsScreen accountType="CUSTOMER" />;
}

export function EmployeeTransactionsScreen() {
  return <TransactionsScreen accountType="EMPLOYEE" />;
}

/**
 * Reports › Financial reports › Customer / Employee transactions (client
 * "Customer / Employee Transaction"; approved templates; spec FIN 05, FIN 10):
 * opening balance, the period's entries by group with subtotals (order-related
 * entries per order), closing balance and the reconciliation of the two.
 */
function TransactionsScreen({ accountType }: { readonly accountType: AccountType }) {
  const copy = COPY[accountType];
  const ids = { account: useId(), group: useId(), currency: useId() };
  const list = useListState({ sort: 'transactionDate', order: 'asc', sortFields: SORT_FIELDS });
  const period = usePeriod('month');
  const account = usePickedParam(copy.param);
  const [group, setGroup] = useParamValue('group');
  const [currency, setCurrency] = useParamValue('currency');
  const groups = accountType === 'CUSTOMER' ? TRANSACTION_GROUPS : EMPLOYEE_TRANSACTION_GROUPS;

  const parameters = compact({ [copy.param]: account.id, ...period.api, group, currency });
  const report = useReport(
    copy.path,
    { ...parameters, page: list.state.page, pageSize: list.state.pageSize },
    TransactionReportSchema,
    account.id !== '',
  );
  const output = useReportOutput();
  const request =
    account.id === ''
      ? null
      : ({ reportType: copy.reportType, parameters } as CreateReportExportRequest);
  const data = account.id === '' ? undefined : report.data;

  return (
    <div className="page-container">
      <ReportsHeader title="Financial reports" />
      <Breadcrumb
        items={[
          { label: 'Reports', href: REPORT_ROUTES.overview },
          { label: 'Financial reports', href: REPORT_ROUTES.financial },
          { label: copy.crumb },
        ]}
      />
      <ReportHead
        icon={<CoinsIcon size={32} />}
        title={copy.title}
        description={copy.description}
        actions={<OutputButtons output={output} request={request} />}
      />
      <OutputStatus output={output} />

      <section className={`panel ${styles.filterBar}`} aria-label="Report filters">
        <OptionPicker
          id={ids.account}
          label={`${copy.account}:`}
          kind={copy.kind}
          placeholder={`Search ${copy.account.toLowerCase()}`}
          value={account.id}
          selectedLabel={account.label}
          onSelect={account.set}
          required
        />
        <div className={styles.filterField}>
          <span className="form-label">Date:</span>
          <DateRangeButton value={period.range} onChange={period.set} subject="Transaction date" />
        </div>
        <FilterSelect
          id={ids.group}
          label="Transaction type:"
          value={group}
          onChange={setGroup}
          anyLabel="All"
          options={groups.map((value) => ({ value, label: TRANSACTION_GROUP_LABELS[value] }))}
        />
        <FilterSelect
          id={ids.currency}
          label="Currency:"
          value={currency}
          onChange={setCurrency}
          anyLabel="All"
          options={CURRENCIES.map((code) => ({
            value: code,
            label: `${code} (${CURRENCY_LABELS[code]})`,
          }))}
        />
      </section>

      {account.id === '' ? (
        <section className={`panel ${styles.section}`}>
          <p className={styles.empty}>{copy.pick}</p>
        </section>
      ) : (
        <>
          <Notice
            message={
              report.error
                ? {
                    tone: 'error',
                    text: reportError(report.error, 'The report could not be loaded'),
                  }
                : null
            }
          />
          {data ? (
            <ReportBody
              report={data}
              accountType={accountType}
              onPage={list.setPage}
              onPageSize={list.setPageSize}
              fetching={report.isFetching}
            />
          ) : (
            <p className={styles.empty}>{report.isFetching ? 'Loading the report…' : ''}</p>
          )}
        </>
      )}

      <ReportFooter>
        PDF totals match the exact filtered on-screen dataset; locked rate snapshots retained. A
        reversal is listed in the group of the entry it reverses.
      </ReportFooter>
    </div>
  );
}

function periodTotal(report: TransactionReport, group: TransactionGroup): string {
  return report.periodTotals.find((total) => total.group === group)?.totalUsd ?? '0';
}

function signedClass(value: string): string {
  if (isNegative(value)) return styles.negative ?? '';
  return formatCents(value) === '0.00' ? '' : (styles.positive ?? '');
}

function ReportBody({
  report,
  accountType,
  onPage,
  onPageSize,
  fetching,
}: {
  readonly report: TransactionReport;
  readonly accountType: AccountType;
  readonly onPage: (page: number) => void;
  readonly onPageSize: (size: number) => void;
  readonly fetching: boolean;
}) {
  const canSeeLedger = useHasPermission('finance.view');
  const equation = [
    formatCents(report.openingBalanceUsd),
    ...report.periodTotals.map((total) => {
      const text = formatCents(total.totalUsd);
      return text.startsWith('-') ? `- ${text.slice(1)}` : `+ ${text}`;
    }),
  ].join(' ');

  return (
    <>
      <div className={`${styles.cards} ${styles.cardsDense}`}>
        <StatCard
          icon={<LayersIcon size={28} />}
          label="Opening balance"
          value={formatUsd(report.openingBalanceUsd)}
        />
        <StatCard
          icon={<PlusIcon size={28} />}
          label="Deposits"
          value={formatSignedUsd(periodTotal(report, 'DEPOSITS'))}
          valueClass={signedClass(periodTotal(report, 'DEPOSITS'))}
        />
        {accountType === 'CUSTOMER' ? (
          <StatCard
            icon={<PlusIcon size={28} />}
            label="Invoice payments"
            value={formatSignedUsd(periodTotal(report, 'INVOICE_PAYMENTS'))}
            valueClass={signedClass(periodTotal(report, 'INVOICE_PAYMENTS'))}
          />
        ) : null}
        <StatCard
          icon={<MinusIcon size={28} />}
          label="Order-related expenses"
          value={formatSignedUsd(periodTotal(report, 'ORDER_RELATED'))}
          valueClass={signedClass(periodTotal(report, 'ORDER_RELATED'))}
        />
        <StatCard
          icon={<MinusIcon size={28} />}
          label="Other expenses"
          value={formatSignedUsd(periodTotal(report, 'OTHER_EXPENSES'))}
          valueClass={signedClass(periodTotal(report, 'OTHER_EXPENSES'))}
        />
        <StatCard
          icon={<LayersIcon size={28} />}
          label="Closing balance"
          value={formatUsd(report.closingBalanceUsd)}
        />
      </div>

      <p
        className={`${styles.reconcile} ${report.filtered || !report.reconciled ? styles.reconcileWarning : ''}`}
        role="status"
      >
        <span>
          <ShieldCheckIcon size={24} /> Reconciliation:
        </span>
        <span className={styles.reconcileEquation}>
          {equation} = {formatCents(report.closingBalanceUsd)}
        </span>
        <span
          className={`status ${report.filtered || !report.reconciled ? 'status-warning' : 'status-completed'}`}
        >
          {report.filtered
            ? 'Filtered view: the listed totals cover only the shown entries'
            : report.reconciled
              ? 'Reconciled'
              : 'Not reconciled'}
        </span>
      </p>

      <div className={styles.split}>
        <section className={`panel ${orderStyles.tableCard}`} aria-labelledby="details-heading">
          <div className={styles.section}>
            <h2 id="details-heading" className={styles.sectionTitle}>
              <FileIcon size={26} />
              Transaction details
            </h2>
          </div>
          <TransactionTable report={report} fetching={fetching} />
          {report.rows.total > 0 ? (
            <Pagination
              page={report.rows.page}
              pageSize={report.rows.pageSize}
              total={report.rows.total}
              noun="transactions"
              onPage={onPage}
              onPageSize={onPageSize}
            />
          ) : null}
        </section>

        <div className={styles.stack}>
          <section className={`panel ${styles.section}`} aria-labelledby="summary-heading">
            <h2 id="summary-heading" className={styles.sectionTitle}>
              <UsersIcon size={26} />
              {accountType === 'CUSTOMER' ? 'Customer' : 'Employee'}
            </h2>
            <div className={styles.spaced}>
              <Pairs
                rows={[
                  ['Name:', report.account.name],
                  [
                    accountType === 'CUSTOMER' ? 'Customer No.:' : 'Employee No.:',
                    report.account.code,
                  ],
                  [
                    accountType === 'CUSTOMER' ? 'Contact:' : 'Department:',
                    report.account.detail ?? '—',
                  ],
                  [
                    'Status:',
                    <span
                      key="status"
                      className={`status ${report.account.archived ? 'status-warning' : 'status-completed'}`}
                    >
                      {report.account.archived ? 'Archived' : 'Active'}
                    </span>,
                  ],
                ]}
              />
            </div>
          </section>
          <TotalsPanel report={report} accountType={accountType} />
          <section className={`panel ${styles.section}`} aria-labelledby="totals-heading">
            <h2 id="totals-heading" className={styles.sectionTitle}>
              <LayersIcon size={26} />
              Report totals
            </h2>
            <div className={styles.spaced}>
              <Pairs
                rows={[
                  ['Transaction count:', String(report.transactionCount)],
                  ['Opening balance:', formatUsd(report.openingBalanceUsd)],
                  ['Closing balance:', formatUsd(report.closingBalanceUsd)],
                ]}
              />
            </div>
            {canSeeLedger ? (
              <div className={styles.asideActions}>
                <Link
                  href={`/finance/ledger?${accountType === 'CUSTOMER' ? 'customerId' : 'employeeId'}=${report.account.id}`}
                  className="button button-secondary"
                >
                  <ExternalLinkIcon size={20} />
                  Open in ledger
                </Link>
              </div>
            ) : null}
          </section>
        </div>
      </div>
    </>
  );
}

/** Where each group and order ends in the whole filtered list (for subtotal rows on a page). */
function groupBounds(report: TransactionReport) {
  const groupEnd = new Map<TransactionGroup, number>();
  const orderEnd = new Map<string, number>();
  let index = 0;
  for (const group of report.groups) {
    if (group.group === 'ORDER_RELATED') {
      let inner = index;
      for (const order of group.orders) {
        inner += order.count;
        orderEnd.set(order.order.id, inner - 1);
      }
    }
    index += group.count;
    groupEnd.set(group.group, index - 1);
  }
  return { groupEnd, orderEnd };
}

function TransactionTable({
  report,
  fetching,
}: {
  readonly report: TransactionReport;
  readonly fetching: boolean;
}) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<TransactionGroup>>(new Set());
  const { groupEnd, orderEnd } = groupBounds(report);
  const offset = (report.rows.page - 1) * report.rows.pageSize;
  const groupTotal = (group: TransactionGroup) =>
    report.groups.find((item) => item.group === group);
  const orderTotal = (orderId: string) =>
    groupTotal('ORDER_RELATED')?.orders.find((item) => item.order.id === orderId);

  const body: ReactNode[] = [];
  let currentGroup: TransactionGroup | null = null;
  let currentOrder: string | null = null;
  report.rows.items.forEach((row, index) => {
    const position = offset + index;
    if (row.group !== currentGroup) {
      currentGroup = row.group;
      currentOrder = null;
      const total = groupTotal(row.group);
      const open = !collapsed.has(row.group);
      body.push(
        <tr key={`group-${row.group}`} className={styles.groupRow}>
          <td colSpan={7}>
            <button
              type="button"
              className={styles.groupToggle}
              aria-expanded={open}
              onClick={() => {
                setCollapsed((current) => {
                  const next = new Set(current);
                  if (next.has(row.group)) next.delete(row.group);
                  else next.add(row.group);
                  return next;
                });
              }}
            >
              <ChevronDownIcon size={18} />
              {TRANSACTION_GROUP_LABELS[row.group]} ({total?.count ?? 0})
            </button>
          </td>
          <td className={`${styles.numeric} ${signedClass(total?.totalUsd ?? '0')}`}>
            {formatSignedUsd(total?.totalUsd ?? '0')}
          </td>
        </tr>,
      );
    }
    const hidden = collapsed.has(row.group);
    if (row.group === 'ORDER_RELATED' && row.order && row.order.id !== currentOrder) {
      currentOrder = row.order.id;
      const total = orderTotal(row.order.id);
      if (!hidden) {
        body.push(
          <tr key={`order-${row.order.id}`}>
            <td colSpan={8}>
              <strong>Order </strong>
              <span className={styles.orderTag}>{row.order.orderNumber}</span>
              <span className={styles.muted}> · {total?.count ?? 0} entries</span>
            </td>
          </tr>,
        );
      }
    }
    if (!hidden) body.push(<EntryRow key={row.id} row={row} />);
    if (
      !hidden &&
      row.group === 'ORDER_RELATED' &&
      row.order &&
      orderEnd.get(row.order.id) === position
    ) {
      const total = orderTotal(row.order.id);
      body.push(
        <tr key={`order-total-${row.order.id}`} className={styles.subtotalRow}>
          <td colSpan={7}>Subtotal — Order-related expenses ({row.order.orderNumber})</td>
          <td className={`${styles.numeric} ${signedClass(total?.totalUsd ?? '0')}`}>
            {formatSignedUsd(total?.totalUsd ?? '0')}
          </td>
        </tr>,
      );
    }
    if (!hidden && groupEnd.get(row.group) === position) {
      const total = groupTotal(row.group);
      body.push(
        <tr key={`group-total-${row.group}`} className={styles.subtotalRow}>
          <td colSpan={7}>Subtotal — {TRANSACTION_GROUP_LABELS[row.group]}</td>
          <td className={`${styles.numeric} ${signedClass(total?.totalUsd ?? '0')}`}>
            {formatSignedUsd(total?.totalUsd ?? '0')}
          </td>
        </tr>,
      );
    }
  });

  return (
    <ScrollArea className={styles.tableScroll}>
      <table className={`data-table ${styles.compactTable}`} aria-busy={fetching}>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Reference</th>
            <th scope="col" className={styles.notMobile}>
              Order
            </th>
            <th scope="col">Description</th>
            <th scope="col" className={styles.numeric}>
              Original amount
            </th>
            <th scope="col" className={`${styles.numeric} ${styles.desktopOnly}`}>
              Rate snapshot
            </th>
            <th scope="col" className={styles.notMobile}>
              Method
            </th>
            <th scope="col" className={styles.numeric}>
              USD effect
            </th>
          </tr>
        </thead>
        <tbody>
          {body.length === 0 ? (
            <tr>
              <td colSpan={8} className={orderStyles.emptyCell}>
                {fetching ? 'Loading…' : 'No transactions in this period.'}
              </td>
            </tr>
          ) : (
            body.map((node, index) => <Fragment key={index}>{node}</Fragment>)
          )}
        </tbody>
      </table>
    </ScrollArea>
  );
}

function EntryRow({ row }: { readonly row: TransactionReportRow }) {
  const canSeeLedger = useHasPermission('finance.view');
  return (
    <tr>
      <td className={orderStyles.dateCell}>{formatDate(row.transactionDate)}</td>
      <td className={styles.nowrap}>
        {canSeeLedger ? (
          <Link href={`/finance/ledger/${row.id}`} className={styles.rowLink}>
            {row.number}
          </Link>
        ) : (
          row.number
        )}
        {row.reversed ? (
          <>
            {' '}
            <span className="status status-danger">Reversed</span>
          </>
        ) : null}
      </td>
      <td className={`${styles.notMobile} ${styles.nowrap}`}>{row.order?.orderNumber ?? '—'}</td>
      <td>{row.description}</td>
      <td className={styles.numeric}>{formatMoney(row.currency, row.amount)}</td>
      <td className={`${styles.numeric} ${styles.desktopOnly}`}>
        {rateText(row.currency, row.unitsPerUsd)}
      </td>
      <td className={styles.notMobile}>
        {row.paymentMethod ? PAYMENT_METHOD_LABELS[row.paymentMethod] : '—'}
      </td>
      <td className={`${styles.numeric} ${signedClass(row.signedUsd)}`}>
        {formatSignedUsd(row.signedUsd)}
      </td>
    </tr>
  );
}

function TotalsPanel({
  report,
  accountType,
}: {
  readonly report: TransactionReport;
  readonly accountType: AccountType;
}) {
  const orderGroup = report.groups.find((group) => group.group === 'ORDER_RELATED');
  if (accountType === 'CUSTOMER') {
    return (
      <section className={`panel ${styles.section}`} aria-labelledby="by-order-heading">
        <h2 id="by-order-heading" className={styles.sectionTitle}>
          <LayersIcon size={26} />
          Totals by order
        </h2>
        {orderGroup && orderGroup.orders.length > 0 ? (
          <table className={`data-table ${styles.compactTable} ${styles.spaced}`}>
            <thead>
              <tr>
                <th scope="col">Order</th>
                <th scope="col" className={styles.numeric}>
                  Entries
                </th>
                <th scope="col" className={styles.numeric}>
                  Net (USD)
                </th>
              </tr>
            </thead>
            <tbody>
              {orderGroup.orders.map((order) => (
                <tr key={order.order.id}>
                  <td className={styles.breakable}>{order.order.orderNumber}</td>
                  <td className={styles.numeric}>{order.count}</td>
                  <td className={`${styles.numeric} ${signedClass(order.totalUsd)}`}>
                    {formatSignedUsd(order.totalUsd)}
                  </td>
                </tr>
              ))}
              <tr className={styles.totalRow}>
                <td>Total (all orders)</td>
                <td className={styles.numeric}>{orderGroup.count}</td>
                <td className={styles.numeric}>{formatSignedUsd(orderGroup.totalUsd)}</td>
              </tr>
            </tbody>
          </table>
        ) : (
          <p className={styles.empty}>No order-related entries in the listed transactions.</p>
        )}
      </section>
    );
  }
  return (
    <section className={`panel ${styles.section}`} aria-labelledby="by-category-heading">
      <h2 id="by-category-heading" className={styles.sectionTitle}>
        <LayersIcon size={26} />
        Totals by category
      </h2>
      <table className={`data-table ${styles.compactTable} ${styles.spaced}`}>
        <thead>
          <tr>
            <th scope="col">Category</th>
            <th scope="col" className={styles.numeric}>
              Amount (USD)
            </th>
          </tr>
        </thead>
        <tbody>
          {report.groups.map((group) => (
            <tr key={group.group}>
              <td>{TRANSACTION_GROUP_LABELS[group.group]}</td>
              <td className={`${styles.numeric} ${signedClass(group.totalUsd)}`}>
                {formatSignedUsd(group.totalUsd)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
