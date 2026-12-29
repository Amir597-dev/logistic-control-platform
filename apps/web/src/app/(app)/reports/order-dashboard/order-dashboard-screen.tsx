'use client';

import {
  type CreateReportExportRequest,
  type OrderClassification,
  OrderDashboardSchema,
  type OrderDashboardRow,
  SHIPMENT_TYPE_LABELS,
  SHIPMENT_TYPES,
} from '@lcs/contracts';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useId } from 'react';

import {
  BuildingIcon,
  CalendarIcon,
  CheckCircleIcon,
  ClockIcon,
  ContainerIcon,
  ExternalLinkIcon,
  FileIcon,
  LayersIcon,
  TruckIcon,
} from '../../../../components/icons';
import { DateRangeButton } from '../../../../components/records/filters/date-range-button';
import { Notice } from '../../../../components/records/notice';
import { RecordCards } from '../../../../components/records/data-table';
import { Pagination } from '../../../../components/records/pagination';
import { useParamWriter } from '../../../../components/records/url-state';
import { useDetailReveal } from '../../../../components/records/use-detail-reveal';
import { useIsMobile } from '../../../../components/records/use-is-mobile';
import { useListState } from '../../../../components/records/use-list-state';
import { OrderStatusBadge } from '../../../../components/status-badge';
import { describeApiError } from '../../../../lib/api/form-errors';
import { formatDate, formatDateTime } from '../../../../lib/format';
import { useHasPermission } from '../../../../lib/session/session-provider';
import orderStyles from '../../orders/orders.module.css';
import { quantityText, REPORTS_API, share, shipmentText } from '../report-display';
import {
  compact,
  FilterSelect,
  OptionPicker,
  OutputButtons,
  OutputStatus,
  Pairs,
  ReportFooter,
  ReportsHeader,
  SearchField,
  StatCard,
  StatusBars,
  useParamValue,
  usePeriod,
  usePickedParam,
  useReport,
  useReportOutput,
} from '../report-parts';
import styles from '../reports.module.css';
import { ScrollArea } from '../../../../components/records/scroll-area';

const SORT_FIELDS = ['orderDate'] as const;

/**
 * Reports › Order dashboard (approved "Order dashboard" templates; spec ORD
 * 06, REP 02): incomplete and completed orders classified with the order
 * state machine, status counts that match the list, planned / waybilled /
 * remaining per order. All dates by default, so no open order is hidden.
 */
export function OrderDashboardScreen() {
  const params = useSearchParams();
  const write = useParamWriter();
  const ids = { customer: useId(), agent: useId(), shipment: useId(), search: useId() };
  const canViewOrders = useHasPermission('orders.view');
  const canManageWaybills = useHasPermission('waybills.manage');
  const canViewWaybills = useHasPermission('waybills.view');
  const canCreateWaybill = canManageWaybills && canViewWaybills;
  const list = useListState({ sort: 'orderDate', order: 'desc', sortFields: SORT_FIELDS });
  const period = usePeriod('all');
  const customer = usePickedParam('customerId');
  const agent = usePickedParam('agentId');
  const [shipmentType, setShipmentType] = useParamValue('shipmentType');
  const [search, setSearch] = useParamValue('search');
  const classification: OrderClassification =
    params.get('view') === 'completed' ? 'COMPLETED' : 'INCOMPLETE';
  const selectedId = params.get('selected');
  const detail = useDetailReveal(selectedId);
  const mobile = useIsMobile();

  const filters = compact({
    ...period.api,
    customerId: customer.id,
    agentId: agent.id,
    shipmentType,
    search,
  });
  const report = useReport(
    `${REPORTS_API}/order-dashboard`,
    { ...filters, classification, page: list.state.page, pageSize: list.state.pageSize },
    OrderDashboardSchema,
  );
  const output = useReportOutput();
  const request = {
    reportType: 'ORDER_DASHBOARD',
    parameters: filters,
  } as CreateReportExportRequest;
  const data = report.data;
  const totals = data?.totals;
  const rows = data?.rows.items ?? [];
  const select = (id: string) => {
    detail.reveal(id);
    write({ selected: id });
  };
  const selected = rows.find((row) => row.id === selectedId) ?? null;

  const emptyText =
    classification === 'COMPLETED'
      ? 'No completed order matches these filters.'
      : 'No incomplete order matches these filters.';

  return (
    <div className="page-container">
      <ReportsHeader
        title="Order dashboard"
        subtitle="Incomplete and completed classifications from the live order state machine"
        actions={<OutputButtons output={output} request={request} />}
      />
      <OutputStatus output={output} />

      <section className={`panel ${styles.filterBar}`} aria-label="Order dashboard filters">
        <div className={styles.filterField}>
          <span className="form-label">Order date</span>
          <DateRangeButton value={period.range} onChange={period.set} subject="Order date" />
        </div>
        <OptionPicker
          id={ids.customer}
          label="Customer"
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
          label="Agent"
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
          label="Shipment type"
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
          label="Bill of Lading"
          placeholder="Search B/L"
          value={search}
          onChange={setSearch}
        />
      </section>

      <Notice
        message={
          report.error
            ? {
                tone: 'error',
                text: describeApiError(report.error, 'The dashboard could not be loaded'),
              }
            : null
        }
      />

      <div className={styles.cards}>
        <StatCard
          icon={<ContainerIcon size={28} />}
          label="Total orders"
          value={totals?.total ?? '—'}
        />
        <StatCard
          icon={<ClockIcon size={28} />}
          label="Incomplete"
          value={totals?.incomplete ?? '—'}
        />
        <StatCard
          icon={<CheckCircleIcon size={28} />}
          label="Completed"
          value={totals?.completed ?? '—'}
        />
        <StatCard
          icon={<LayersIcon size={28} />}
          label="Completion rate"
          value={totals ? `${totals.completionRate}%` : '—'}
        />
      </div>

      {totals ? (
        <div className={styles.split}>
          <section className={`panel ${styles.section}`} aria-labelledby="distribution-heading">
            <h2 id="distribution-heading" className={styles.sectionTitle}>
              <ContainerIcon size={28} />
              Order status distribution
            </h2>
            <div className={styles.spaced}>
              <StatusBars totals={totals} />
            </div>
          </section>
          <section className={`panel ${styles.section}`} aria-labelledby="split-heading">
            <h2 id="split-heading" className={styles.sectionTitle}>
              <ClockIcon size={28} />
              Order completion split
            </h2>
            <div className={`${styles.donutWrap} ${styles.spaced}`}>
              <div
                className={styles.donut}
                role="img"
                aria-label={`${String(totals.incomplete)} incomplete and ${String(totals.completed)} completed of ${String(totals.total)} orders`}
                style={{
                  background:
                    totals.total === 0
                      ? 'var(--gray-200)'
                      : `conic-gradient(#22a447 0 ${String(share(totals.completed, totals.total))}%, #1f62e8 0 100%)`,
                }}
              >
                <span className={styles.donutHole}>
                  <strong>{totals.total}</strong>
                  <span>Orders</span>
                </span>
              </div>
              <ul className={styles.legend}>
                <li>
                  <span
                    className={`${styles.swatch} ${styles.color_PROCESSING}`}
                    aria-hidden="true"
                  />
                  {totals.total === 0 ? '0.0' : (100 - Number(totals.completionRate)).toFixed(1)}%
                  Incomplete ({totals.incomplete})
                </li>
                <li>
                  <span
                    className={`${styles.swatch} ${styles.color_COMPLETED}`}
                    aria-hidden="true"
                  />
                  {totals.completionRate}% Completed ({totals.completed})
                </li>
              </ul>
            </div>
          </section>
        </div>
      ) : null}

      <div className={`${styles.switcher} ${styles.spaced}`} role="group" aria-label="Orders shown">
        {(['INCOMPLETE', 'COMPLETED'] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={classification === value}
            onClick={() => {
              write({
                view: value === 'COMPLETED' ? 'completed' : null,
                page: null,
                selected: null,
              });
            }}
          >
            {value === 'INCOMPLETE' ? 'Incomplete' : 'Completed'} (
            {value === 'INCOMPLETE' ? (totals?.incomplete ?? 0) : (totals?.completed ?? 0)})
          </button>
        ))}
      </div>

      <div className={styles.split}>
        {mobile ? (
          <section aria-label="Orders">
            <RecordCards
              caption="Orders"
              rows={rows}
              loading={report.isFetching}
              idPrefix={ids.search}
              emptyText={emptyText}
              selectedId={selectedId}
              onSelect={(row) => {
                select(row.id);
              }}
              title={(row) => row.orderNumber}
              card={(row) => ({
                leading: <FileIcon size={26} />,
                badge: <OrderStatusBadge status={row.status} />,
                lines: [
                  { label: 'Customer', icon: <BuildingIcon size={18} />, value: row.customer.name },
                  {
                    label: 'Shipment',
                    icon: <ContainerIcon size={18} />,
                    value: shipmentText(row.progress),
                  },
                  {
                    label: 'Progress',
                    icon: <TruckIcon size={18} />,
                    value: `Waybilled ${quantityText(row.progress.waybilled)} of ${quantityText(row.progress.planned)} · ${quantityText(row.progress.remaining)} left`,
                  },
                  {
                    label: 'Order date',
                    icon: <CalendarIcon size={18} />,
                    value: formatDate(row.orderDate),
                  },
                ],
              })}
            />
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
        ) : (
          <section className={`panel ${orderStyles.tableCard}`} aria-label="Orders">
            <ScrollArea className={styles.tableScroll}>
              <table className="data-table" aria-busy={report.isFetching}>
                <thead>
                  <tr>
                    <th scope="col">Order/B-L</th>
                    <th scope="col">Customer</th>
                    <th scope="col">Shipment</th>
                    <th scope="col" className={styles.numeric}>
                      Planned
                    </th>
                    <th scope="col" className={styles.numeric}>
                      Waybilled
                    </th>
                    <th scope="col" className={styles.numeric}>
                      Remaining
                    </th>
                    <th scope="col">Status</th>
                    <th scope="col">Order date</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className={orderStyles.emptyCell}>
                        {report.isFetching ? 'Loading…' : emptyText}
                      </td>
                    </tr>
                  ) : (
                    rows.map((row) => (
                      <tr
                        key={row.id}
                        className={`${orderStyles.clickableRow}${row.id === selectedId ? ' is-selected' : ''}`}
                        onClick={() => {
                          select(row.id);
                        }}
                      >
                        <td>
                          <button
                            type="button"
                            className={styles.numberButton}
                            aria-current={row.id === selectedId ? 'true' : undefined}
                            onClick={() => {
                              select(row.id);
                            }}
                          >
                            {row.orderNumber}
                          </button>
                        </td>
                        <td>{row.customer.name}</td>
                        <td>{shipmentText(row.progress)}</td>
                        <td className={styles.numeric}>{quantityText(row.progress.planned)}</td>
                        <td className={styles.numeric}>{quantityText(row.progress.waybilled)}</td>
                        <td className={styles.numeric}>{quantityText(row.progress.remaining)}</td>
                        <td>
                          <OrderStatusBadge status={row.status} />
                        </td>
                        <td className={orderStyles.dateCell}>{formatDate(row.orderDate)}</td>
                      </tr>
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
                noun="orders"
                onPage={list.setPage}
                onPageSize={list.setPageSize}
              />
            ) : null}
          </section>
        )}

        <div ref={detail.ref}>
          <SelectedOrder
            order={selected}
            canViewOrders={canViewOrders}
            canCreateWaybill={canCreateWaybill}
          />
        </div>
      </div>

      <ReportFooter>
        Classifications use the same status definitions as the Orders API and update only after
        committed changes. Incomplete: Pending, Processing, Goods in Freezone and Partially Shipped.
      </ReportFooter>
    </div>
  );
}

function SelectedOrder({
  order,
  canViewOrders,
  canCreateWaybill,
}: {
  readonly order: OrderDashboardRow | null;
  readonly canViewOrders: boolean;
  readonly canCreateWaybill: boolean;
}) {
  if (!order) {
    return (
      <section className={`panel ${styles.section}`} aria-label="Selected order">
        <p className={styles.empty}>Select an order to see its progress.</p>
      </section>
    );
  }
  const unit = order.progress.shipmentType === 'BULK' ? ` ${order.progress.bulkUnit ?? ''}` : '';
  return (
    <section className={`panel ${styles.section}`} aria-label={`Order ${order.orderNumber}`}>
      <div className={styles.sectionHeader}>
        <h2 className={styles.sectionTitle}>{order.orderNumber}</h2>
        <OrderStatusBadge status={order.status} />
      </div>
      <Pairs
        rows={[
          ['Customer:', order.customer.name],
          ['Agent:', order.agent.name],
          ['Shipment:', shipmentText(order.progress)],
          ['Operations:', String(order.operations)],
          [
            'Waybilled:',
            `${quantityText(order.progress.waybilled)} / ${quantityText(order.progress.planned)}${unit}`,
          ],
          ['Remaining:', `${quantityText(order.progress.remaining)}${unit}`],
          ['Last activity:', formatDateTime(order.lastActivityAt)],
        ]}
      />
      {canViewOrders || canCreateWaybill ? (
        <div className={styles.asideActions}>
          {canViewOrders ? (
            <Link href={`/orders/${order.id}`} className="button button-secondary">
              <ExternalLinkIcon size={20} />
              View order
            </Link>
          ) : null}
          {canCreateWaybill && order.status !== 'PENDING' && order.status !== 'COMPLETED' ? (
            <Link href={`/waybills/new?orderId=${order.id}`} className="button button-secondary">
              <TruckIcon size={20} />
              New waybill
            </Link>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
