'use client';

import {
  OperationsDashboardSchema,
  SHIPMENT_TYPE_LABELS,
  SHIPMENT_TYPES,
  STALE_ORDER_HOURS,
} from '@lcs/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useId } from 'react';

import {
  ContainerIcon,
  DocumentLinesIcon,
  ExternalLinkIcon,
  FileIcon,
  LayersIcon,
  PlusIcon,
  TruckIcon,
  CheckCircleIcon,
  ChevronRightIcon,
} from '../../../components/icons';
import { DateRangeButton } from '../../../components/records/filters/date-range-button';
import { Notice } from '../../../components/records/notice';
import { OrderStatusBadge } from '../../../components/status-badge';
import { describeApiError } from '../../../lib/api/form-errors';
import { useHasPermission } from '../../../lib/session/session-provider';
import { DASHBOARDS_API, share } from '../reports/report-display';
import {
  ActionCenter,
  ActivityStrip,
  DashboardHeader,
  FilterSelect,
  ProgressBar,
  SplitBar,
  StatCard,
  StatusBars,
  useParamValue,
  usePeriod,
  useReport,
} from '../reports/report-parts';
import styles from '../reports/reports.module.css';
import { ScrollArea } from '../../../components/records/scroll-area';

/**
 * Operations dashboard (approved template): order flow by status, the
 * operational queue of incomplete orders with their next step, fulfilment
 * and document readiness and the recent order, operation and waybill
 * activity. Figures without backing in the records (blocked operations,
 * missing required attachments) are not shown (ADR 0010).
 */
export function OperationsDashboard({ switcher }: { readonly switcher: ReactNode }) {
  const ids = { owner: useId(), shipment: useId() };
  const canCreateOrders = useHasPermission('orders.manage');
  const canPostOperations = useHasPermission('operations.manage');
  const canViewOperations = useHasPermission('operations.view');
  const canViewOrders = useHasPermission('orders.view');
  const period = usePeriod('all');
  const [ownerParam, setOwner] = useParamValue('owner');
  const [shipmentType, setShipmentType] = useParamValue('shipmentType');
  // Order creators see their own orders first (ADR 0010); "all" is one choice away.
  const owner = ownerParam || (canCreateOrders ? 'me' : 'all');
  const query = useReport(
    `${DASHBOARDS_API}/operations`,
    { ...period.api, owner, shipmentType: shipmentType || undefined },
    OperationsDashboardSchema,
  );
  const data = query.data;
  const orders = data?.orders ?? null;
  const operations = data?.operations ?? null;

  return (
    <div className="page-container">
      <DashboardHeader
        title="Operations Dashboard"
        subtitle="Move active orders from intake through fulfilled waybills."
        generatedAt={data?.generatedAt}
        refreshing={query.isFetching}
        onRefresh={() => {
          void query.refetch();
        }}
        action={
          canPostOperations ? (
            <Link href="/operations/new" className="button button-primary">
              <PlusIcon size={22} />
              Create operation
            </Link>
          ) : null
        }
        switcher={switcher}
      />

      <section className={`panel ${styles.filterBar}`} aria-label="Dashboard filters">
        <div className={styles.filterField}>
          <span className="form-label">Order date</span>
          <DateRangeButton value={period.range} onChange={period.set} subject="Order date" />
        </div>
        {canViewOrders ? (
          <div className={styles.filterField}>
            <label className="form-label" htmlFor={ids.owner}>
              Owner
            </label>
            <select
              id={ids.owner}
              className={styles.select}
              value={owner}
              onChange={(event) => {
                setOwner(event.target.value);
              }}
            >
              <option value="all">All operations staff</option>
              <option value="me">Me</option>
              {(data?.owners ?? []).map((user) => (
                <option key={user.id} value={user.id}>
                  {user.displayName}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <FilterSelect
          id={ids.shipment}
          label="Shipment"
          value={shipmentType}
          onChange={setShipmentType}
          anyLabel="All types"
          options={SHIPMENT_TYPES.map((type) => ({
            value: type,
            label: SHIPMENT_TYPE_LABELS[type],
          }))}
        />
        {canViewOperations ? (
          <div className={styles.filterField}>
            <Link href="/operations" className={styles.sectionLink}>
              Open operations
              <ExternalLinkIcon size={18} />
            </Link>
          </div>
        ) : null}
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
        {orders ? (
          <StatCard
            icon={<ContainerIcon size={28} />}
            label="Incomplete orders"
            value={orders.totals.incomplete}
          />
        ) : null}
        {operations ? (
          <StatCard
            icon={<LayersIcon size={28} />}
            label="Active operations"
            value={operations.active}
            caption="Operations of incomplete orders"
          />
        ) : null}
        {orders ? (
          <StatCard
            icon={<TruckIcon size={28} />}
            label="Partially shipped"
            value={orders.partiallyShipped}
          />
        ) : null}
        {operations ? (
          <StatCard
            icon={<FileIcon size={28} />}
            label="Optional documents missing"
            value={operations.missingOptional}
          />
        ) : null}
      </div>

      <div className={styles.splitEven}>
        {orders ? (
          <section className={`panel ${styles.section}`} aria-labelledby="flow-heading">
            <div className={styles.sectionHeader}>
              <h2 id="flow-heading" className={styles.sectionTitle}>
                <ContainerIcon size={28} />
                Order flow
              </h2>
              <Link href="/orders" className={styles.sectionLink}>
                Open orders
                <ExternalLinkIcon size={18} />
              </Link>
            </div>
            <StatusBars totals={orders.totals} />
            <SplitBar totals={orders.totals} withPercent={false} />
          </section>
        ) : null}
        <ActionCenter
          title="Operations action center"
          actions={data?.actions ?? []}
          noun={['item needs action', 'items need action']}
        />
      </div>

      {orders ? (
        <div className={`${styles.splitThree} ${styles.spaced}`}>
          <section className={`panel ${styles.section}`} aria-labelledby="queue-heading">
            <h2 id="queue-heading" className={styles.sectionTitle}>
              <LayersIcon size={28} />
              {owner === 'me' ? 'My operational queue' : 'Operational queue'}
            </h2>
            <ScrollArea className={`${styles.tableScroll} ${styles.spaced}`}>
              <table className={`data-table ${styles.compactTable}`}>
                <thead>
                  <tr>
                    <th scope="col">Priority</th>
                    <th scope="col">Order / customer</th>
                    <th scope="col">Current state</th>
                    <th scope="col">Next action</th>
                    <th scope="col" className={styles.notMobile}>
                      Owner
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {orders.queue.length === 0 ? (
                    <tr>
                      <td colSpan={5} className={styles.empty}>
                        No incomplete orders.
                      </td>
                    </tr>
                  ) : (
                    orders.queue.map((item) => (
                      <tr key={item.orderId}>
                        <td>
                          <span
                            className={`status ${styles[`priority_${item.priority}`] ?? ''}`}
                            title={
                              item.priority === 'HIGH'
                                ? `No activity for over ${String(STALE_ORDER_HOURS)} hours`
                                : undefined
                            }
                          >
                            {item.priority === 'HIGH' ? 'High' : 'Medium'}
                          </span>
                        </td>
                        <td>
                          <Link href={`/orders/${item.orderId}`} className={styles.rowLink}>
                            {item.orderNumber}
                          </Link>
                          <br />
                          <span className={styles.muted}>{item.customerName}</span>
                        </td>
                        <td>
                          <OrderStatusBadge status={item.status} />
                        </td>
                        <td>{item.nextActionLabel}</td>
                        <td className={styles.notMobile}>{item.owner.displayName}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </ScrollArea>
            {orders.queueTotal > orders.queue.length ? (
              <p className={styles.muted}>
                Showing {orders.queue.length} of {orders.queueTotal} incomplete orders.
              </p>
            ) : null}
            <Link href="/orders" className={`${styles.sectionLink} ${styles.spaced}`}>
              <ExternalLinkIcon size={18} />
              View all orders
            </Link>
          </section>

          <section className={`panel ${styles.section}`} aria-labelledby="fulfilment-heading">
            <h2 id="fulfilment-heading" className={styles.sectionTitle}>
              <TruckIcon size={28} />
              Fulfillment readiness
            </h2>
            <p className={`${styles.sectionHeader} ${styles.spaced}`}>
              <strong>Waybill completion</strong>
              <span>
                {orders.totals.completed} {orders.totals.completed === 1 ? 'order' : 'orders'}{' '}
                completed
              </span>
            </p>
            <ProgressBar
              value={share(orders.totals.completed, orders.totals.total)}
              tone="success"
              label="Completed orders"
            />
            <ReadinessLine
              icon={<TruckIcon size={22} />}
              text={`${String(orders.partiallyShipped)} partially shipped`}
              href="/orders?status=PARTIALLY_SHIPPED"
            />
            <ReadinessLine
              icon={<LayersIcon size={22} />}
              text={`${String(orders.readyForWaybill)} need a first waybill`}
              href="/waybills/new"
            />
            <ReadinessLine
              icon={<ContainerIcon size={22} />}
              text={`${String(orders.containersNotRecorded)} with containers not recorded`}
              href={null}
            />
          </section>

          {operations ? (
            <section className={`panel ${styles.section}`} aria-labelledby="documents-heading">
              <h2 id="documents-heading" className={styles.sectionTitle}>
                <DocumentLinesIcon size={28} />
                Document readiness
              </h2>
              <p className={styles.spaced}>
                <strong>
                  {operations.allDocuments} / {operations.active}
                </strong>{' '}
                active operations have every optional document
              </p>
              <ProgressBar
                value={share(operations.allDocuments, operations.active)}
                label="Operations with every optional document"
              />
              <ReadinessLine
                icon={<CheckCircleIcon size={22} />}
                text={`${String(operations.active)} invoice attachments (required at posting)`}
                href={null}
              />
              <ReadinessLine
                icon={<FileIcon size={22} />}
                text={`${String(operations.missingOptional)} with optional documents pending`}
                href="/operations"
              />
            </section>
          ) : null}
        </div>
      ) : null}

      <div className={styles.spaced}>
        <ActivityStrip title="Recent operations activity" items={data?.activity ?? []} />
      </div>
    </div>
  );
}

function ReadinessLine({
  icon,
  text,
  href,
}: {
  readonly icon: ReactNode;
  readonly text: string;
  readonly href: string | null;
}) {
  const content = (
    <>
      <span aria-hidden="true">{icon}</span>
      <span>{text}</span>
      {href ? <ChevronRightIcon size={20} /> : null}
    </>
  );
  return href ? (
    <Link href={href} className={styles.readinessLine}>
      {content}
    </Link>
  ) : (
    <p className={styles.readinessLine}>{content}</p>
  );
}
