'use client';

import {
  ORDER_STATUS_LABELS,
  ORDER_STATUSES,
  type OrderAgentOption,
  OrderAgentOptionSchema,
  type OrderStatus,
  type OrderSummary,
  OrderSummarySchema,
  SHIPMENT_TYPE_LABELS,
  SHIPMENT_TYPES,
} from '@lcs/contracts';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useId, useMemo } from 'react';
import { z } from 'zod';

import {
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  ContainerIcon,
  ExternalLinkIcon,
  FileIcon,
  InfoIcon,
  LockIcon,
  PlusIcon,
  SortIcon,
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
import { OrderStatusBadge } from '../../../components/status-badge';
import { apiRequest } from '../../../lib/api/client';
import { describeApiError } from '../../../lib/api/form-errors';
import { formatDate } from '../../../lib/format';
import { useHasPermission } from '../../../lib/session/session-provider';
import {
  agentLabel,
  planText,
  progressAmount,
  progressPercent,
  progressSummary,
  shipmentText,
} from './order-display';
import { ChargesPanel, ContainersTable, ORDERS_PATH, StatusStepper, useOrder } from './order-parts';
import styles from './orders.module.css';
import { ScrollArea } from '../../../components/records/scroll-area';

/** Sort choices of the toolbar: field and direction together. */
const SORT_OPTIONS = [
  { value: 'orderDate:desc', field: 'Order Date', direction: 'newest' },
  { value: 'orderDate:asc', field: 'Order Date', direction: 'oldest' },
  { value: 'orderNumber:asc', field: 'Order No.', direction: 'A–Z' },
  { value: 'orderNumber:desc', field: 'Order No.', direction: 'Z–A' },
  { value: 'createdAt:desc', field: 'Created', direction: 'newest' },
] as const;
const SORT_FIELDS = ['orderDate', 'orderNumber', 'createdAt'] as const;

/** Reads the status tab from the URL; anything else means all orders. */
function parseStatus(value: string | null): OrderStatus | null {
  return ORDER_STATUSES.includes(value as OrderStatus) ? (value as OrderStatus) : null;
}

/** Orders list (approved "Order list" templates; spec ORD 06, ORD 07). */
export function OrdersScreen() {
  const params = useSearchParams();
  const router = useRouter();
  const write = useParamWriter();
  const mobile = useIsMobile();
  const canManage = useHasPermission('orders.manage');
  const ids = { heading: useId(), sort: useId() };

  const list = useListState({ sort: 'orderDate', order: 'desc', sortFields: SORT_FIELDS });
  const status = parseStatus(params.get('status'));
  const selectedId = params.get('selected');
  const detail = useDetailReveal(selectedId);
  const range = parseDayRange(params.get('from'), params.get('to'));

  // Agents for the filter, archived ones included so older orders can be found.
  const agents = useQuery({
    queryKey: [`${ORDERS_PATH}/agent-options`, { status: 'all' }],
    queryFn: ({ signal }) =>
      apiRequest(`${ORDERS_PATH}/agent-options?status=all`, {
        schema: z.array(OrderAgentOptionSchema),
        signal,
      }),
    staleTime: 60_000,
  });
  const filterFields = useMemo<readonly FilterField[]>(
    () => [
      {
        kind: 'select',
        name: 'agentId',
        label: 'Agent',
        anyLabel: 'All agents',
        options: (agents.data ?? []).map((agent: OrderAgentOption) => ({
          value: agent.id,
          label: agent.archived ? `${agent.name} (archived)` : agent.name,
        })),
      },
      {
        kind: 'select',
        name: 'shipmentType',
        label: 'Shipment type',
        anyLabel: 'Bulk and container',
        options: SHIPMENT_TYPES.map((type) => ({ value: type, label: SHIPMENT_TYPE_LABELS[type] })),
      },
    ],
    [agents.data],
  );
  const filters = useFilters(filterFields);

  const orders = useRecordList<OrderSummary>({
    path: ORDERS_PATH,
    schema: OrderSummarySchema,
    params: {
      search: list.state.search || undefined,
      status: status ?? undefined,
      agentId: filters.values.agentId || undefined,
      shipmentType: filters.values.shipmentType || undefined,
      from: range?.from,
      to: range ? addDays(range.to, 1) : undefined,
      sort: list.state.sort,
      order: list.state.order,
    },
    page: list.state.page,
    pageSize: list.state.pageSize,
    loadMore: false,
  });

  const openDetail = (order: OrderSummary) => {
    router.push(`/orders/${order.id}`);
  };
  const select = (order: OrderSummary) => {
    if (mobile) openDetail(order);
    else {
      detail.reveal(order.id);
      write({ selected: order.id });
    }
  };
  const sortOption =
    SORT_OPTIONS.find((option) => option.value === `${list.state.sort}:${list.state.order}`) ??
    SORT_OPTIONS[0];

  return (
    <div className="page-container">
      <header className={styles.listHeader}>
        <div className={styles.listTitleBlock}>
          <h1>Orders</h1>
          <p className={styles.subtitle}>Manage shipment orders</p>
        </div>
        {canManage ? (
          <Link href="/orders/new" className={`button button-primary ${styles.newOrder}`}>
            <PlusIcon size={22} />
            New order
          </Link>
        ) : null}
      </header>

      <nav className={styles.statusTabs} aria-label="Order status">
        {[null, ...ORDER_STATUSES].map((value) => {
          const active = status === value;
          return (
            <button
              key={value ?? 'all'}
              type="button"
              className={`${styles.statusTab}${active ? ` ${styles.statusTabActive}` : ''}`}
              aria-pressed={active}
              onClick={() => {
                write({ status: value, page: null, selected: null });
              }}
            >
              {value === null ? (mobile ? 'All' : 'All orders') : ORDER_STATUS_LABELS[value]}
            </button>
          );
        })}
      </nav>

      <div className={styles.toolbarRow}>
        <ListToolbar
          search={list.state.search}
          onSearch={list.setSearch}
          searchLabel="Search B/L, customer, agent or container"
          filters={filters}
          filterTitle="Filter orders"
          trailing={
            <div className={styles.toolbarTrailing}>
              <DateRangeButton
                value={range}
                subject="Order"
                emptyLabel="Date range"
                onChange={(next) => {
                  write({ from: next?.from ?? null, to: next?.to ?? null, page: null });
                }}
              />
              <div className={styles.sortBox}>
                <span className={styles.sortFace} aria-hidden="true">
                  <SortIcon size={20} />
                  <span className={styles.notMobile}>
                    Sort: <strong>{sortOption.field}</strong> ({sortOption.direction})
                  </span>
                  <span className={styles.mobileOnly}>Sort</span>
                  <ChevronDownIcon size={18} />
                </span>
                <label htmlFor={ids.sort} className="visually-hidden">
                  Sort orders
                </label>
                <select
                  id={ids.sort}
                  className={styles.sortSelect}
                  value={sortOption.value}
                  onChange={(event) => {
                    const [sort = 'orderDate', order = 'desc'] = event.target.value.split(':');
                    const isDefault = sort === 'orderDate' && order === 'desc';
                    write({
                      sort: isDefault ? null : sort,
                      order: isDefault ? null : order,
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
        <p className={styles.orderCount} aria-live="polite">
          {orders.total === null
            ? ''
            : `${String(orders.total)} ${orders.total === 1 ? 'order' : 'orders'}`}
        </p>
      </div>

      <Notice
        message={
          orders.error
            ? {
                tone: 'error',
                text: describeApiError(orders.error, 'The orders could not be loaded'),
              }
            : null
        }
      />

      <div
        className={`${styles.listLayout}${selectedId ? ` ${styles.listLayoutWithPreview}` : ''}`}
      >
        <section className={`panel ${styles.tableCard}`} aria-labelledby={ids.heading}>
          <h2 id={ids.heading} className="visually-hidden">
            {status ? `${ORDER_STATUS_LABELS[status]} orders` : 'All orders'}
          </h2>
          <ScrollArea className={styles.tableScroll}>
            <table className={`data-table ${styles.ordersTable}`} aria-busy={orders.fetching}>
              <thead>
                <tr>
                  <th scope="col">
                    <span className={styles.notMobile}>Order No. / B/L No.</span>
                    <span className={styles.mobileOnly}>
                      B/L No.
                      <br />
                      Customer
                    </span>
                  </th>
                  <th scope="col" className={styles.notMobile}>
                    Customer
                  </th>
                  <th scope="col" className={styles.desktopOnly}>
                    Agent
                  </th>
                  <th scope="col">Shipment</th>
                  <th scope="col" className={`${styles.desktopOnly} ${styles.numericCell}`}>
                    Planned
                  </th>
                  <th scope="col" className={`${styles.desktopOnly} ${styles.numericCell}`}>
                    Shipped
                  </th>
                  <th scope="col" className={`${styles.desktopOnly} ${styles.numericCell}`}>
                    Remaining
                  </th>
                  <th scope="col" className={styles.mobileOnly}>
                    Progress
                  </th>
                  <th scope="col">Status</th>
                  <th scope="col">Order Date</th>
                  <th scope="col">
                    <span className="visually-hidden">Open</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {orders.items.length === 0 ? (
                  <tr>
                    <td colSpan={11} className={styles.emptyCell}>
                      {orders.fetching
                        ? 'Loading…'
                        : list.state.search || status || filters.count > 0 || range
                          ? 'No order matches these filters.'
                          : 'No orders yet.'}
                    </td>
                  </tr>
                ) : (
                  orders.items.map((order) => {
                    const selected = order.id === selectedId;
                    return (
                      <tr
                        key={order.id}
                        className={`${styles.clickableRow}${selected ? ' is-selected' : ''}`}
                        onClick={(event) => {
                          if ((event.target as Element).closest('a, button')) return;
                          select(order);
                        }}
                      >
                        <td>
                          <button
                            type="button"
                            className={styles.orderNumberButton}
                            aria-current={selected ? 'true' : undefined}
                            onClick={() => {
                              select(order);
                            }}
                          >
                            {order.orderNumber}
                          </button>
                          <span className={`${styles.mobileOnly} ${styles.secondaryLine}`}>
                            {order.customer.companyName}
                          </span>
                        </td>
                        <td className={styles.notMobile}>{order.customer.companyName}</td>
                        <td className={styles.desktopOnly}>{order.agent.name}</td>
                        <td>
                          {shipmentText(order)}
                          {order.bulk ? (
                            <span className={`${styles.tabletOnly} ${styles.secondaryLine}`}>
                              {progressAmount(order.progress, order.progress.planned)}
                            </span>
                          ) : null}
                        </td>
                        <td className={`${styles.desktopOnly} ${styles.numericCell}`}>
                          {progressAmount(order.progress, order.progress.planned)}
                        </td>
                        <td className={`${styles.desktopOnly} ${styles.numericCell}`}>
                          {progressAmount(order.progress, order.progress.shipped)}
                        </td>
                        <td className={`${styles.desktopOnly} ${styles.numericCell}`}>
                          {progressAmount(order.progress, order.progress.remaining)}
                        </td>
                        <td className={styles.mobileOnly}>
                          {progressSummary(order.progress)}
                          <span
                            className={`${styles.miniBar}${progressPercent(order.progress) === 100 ? ` ${styles.miniBarDone}` : ''}`}
                            aria-hidden="true"
                          >
                            <span
                              style={{ width: `${String(progressPercent(order.progress))}%` }}
                            />
                          </span>
                        </td>
                        <td>
                          <OrderStatusBadge status={order.status} />
                        </td>
                        <td className={styles.dateCell}>{formatDate(order.orderDate)}</td>
                        <td className={styles.chevronCell}>
                          <Link
                            href={`/orders/${order.id}`}
                            className={styles.chevronLink}
                            aria-label={`Open order ${order.orderNumber}`}
                          >
                            <ChevronRightIcon size={20} />
                          </Link>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </ScrollArea>
          {orders.total !== null && orders.total > 0 ? (
            <Pagination
              page={orders.page}
              pageSize={orders.pageSize}
              total={orders.total}
              noun="orders"
              onPage={list.setPage}
              onPageSize={list.setPageSize}
            />
          ) : null}
        </section>

        {selectedId && !mobile ? (
          <div ref={detail.ref}>
            <OrderPreview
              orderId={selectedId}
              onClose={() => {
                write({ selected: null });
              }}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Summary of the selected order below (desktop) or beside (tablet) the list. */
function OrderPreview({
  orderId,
  onClose,
}: {
  readonly orderId: string;
  readonly onClose: () => void;
}) {
  const order = useOrder(orderId);
  const ids = { title: useId(), info: useId(), shipment: useId(), charges: useId() };
  if (order.isPending) {
    return (
      <section className={`panel ${styles.preview}`} aria-busy="true">
        <p className="helper-text">Loading the order…</p>
      </section>
    );
  }
  if (order.isError) {
    return (
      <section className={`panel ${styles.preview}`}>
        <Notice
          message={{
            tone: 'error',
            text: describeApiError(order.error, 'The order could not be loaded'),
          }}
        />
      </section>
    );
  }
  const data = order.data;
  const completed = data.status === 'COMPLETED';
  return (
    <section className={`panel ${styles.preview}`} aria-labelledby={ids.title}>
      <div className={styles.previewHeader}>
        <div className={styles.titleRow}>
          <h2 id={ids.title}>Order {data.orderNumber}</h2>
          <OrderStatusBadge status={data.status} />
          {completed ? (
            <p className={styles.lockedNote}>
              <LockIcon size={20} />
              Completed order — locked
            </p>
          ) : null}
        </div>
        <button
          type="button"
          className={styles.closeButton}
          aria-label="Close the order summary"
          onClick={onClose}
        >
          <CloseIcon size={22} />
        </button>
      </div>
      <StatusStepper order={data} />
      <div className={styles.previewGrid}>
        <section aria-labelledby={ids.info}>
          <h3 id={ids.info} className={styles.previewHeading}>
            <FileIcon size={22} />
            Order information
          </h3>
          <dl className={`${styles.infoList} ${styles.previewInfo}`}>
            <InfoRow label="Customer" value={data.customer.companyName} />
            <InfoRow label="Agent" value={agentLabel(data.agent)} />
            <InfoRow label="Order date" value={formatDate(data.orderDate)} />
            <InfoRow label="B/L No." value={data.orderNumber} strong />
            <InfoRow label="Goods description" value={data.goodsDescription} />
            <InfoRow label="Remarks" value={data.remarks ?? '—'} />
          </dl>
        </section>
        <section aria-labelledby={ids.shipment}>
          <h3 id={ids.shipment} className={styles.previewHeading}>
            <ContainerIcon size={22} />
            {data.shipmentType === 'CONTAINER' ? 'Shipment & container' : 'Shipment'}
          </h3>
          <dl className={`${styles.infoList} ${styles.previewInfo}`}>
            <InfoRow label="Type" value={SHIPMENT_TYPE_LABELS[data.shipmentType]} />
            <InfoRow
              label="Cargo"
              value={
                data.containerPlan
                  ? `${planText(data)} — ${data.goodsDescription}`
                  : `${progressAmount(data.progress, data.progress.planned)} — ${data.goodsDescription}`
              }
            />
          </dl>
          <dl className={styles.progressInline}>
            <div>
              <dt>Planned:</dt>
              <dd>{progressAmount(data.progress, data.progress.planned)}</dd>
            </div>
            <div>
              <dt>Shipped:</dt>
              <dd>{progressAmount(data.progress, data.progress.shipped)}</dd>
            </div>
            <div>
              <dt>Remaining:</dt>
              <dd>{progressAmount(data.progress, data.progress.remaining)}</dd>
            </div>
          </dl>
          {data.shipmentType === 'CONTAINER' ? (
            <ContainersTable
              containers={data.containers}
              caption={`Containers of order ${data.orderNumber}`}
            />
          ) : null}
        </section>
        <div>
          <ChargesPanel charges={data.charges} headingId={ids.charges} />
          {completed ? (
            <p className={styles.previewNote}>
              <InfoIcon size={20} />
              Completed orders are locked.
            </p>
          ) : null}
          <Link
            href={`/orders/${data.id}`}
            className={`button button-secondary ${styles.fullDetails}`}
          >
            <ExternalLinkIcon size={20} />
            View full details
          </Link>
        </div>
      </div>
    </section>
  );
}

function InfoRow({
  label,
  value,
  strong = false,
}: {
  readonly label: string;
  readonly value: string;
  readonly strong?: boolean;
}) {
  return (
    <div className={styles.infoRow}>
      <dt>{label}</dt>
      <dd>{strong ? <strong>{value}</strong> : value}</dd>
    </div>
  );
}
