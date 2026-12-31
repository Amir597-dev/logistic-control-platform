'use client';

import {
  BULK_QUANTITY_UNIT_LABELS,
  ORDER_STATUS_LABELS,
  type OrderDetail,
  SHIPMENT_TYPE_LABELS,
} from '@lcs/contracts';
import Link from 'next/link';
import { useId } from 'react';

import { LockIcon } from '../../../components/icons';
import { Notice } from '../../../components/records/notice';
import { OrderStatusBadge } from '../../../components/status-badge';
import { describeApiError } from '../../../lib/api/form-errors';
import { formatDate, formatDateTime, formatDecimal } from '../../../lib/format';
import { useHasPermission } from '../../../lib/session/session-provider';
import { OrderCostsSection } from '../finance/order-costs';
import { OrderOperationsSection } from '../operations/order-operations-section';
import { OrderWaybillsSection } from '../waybills/order-waybills-section';
import { agentLabel, categoryRows, customerLabel } from './order-display';
import { ChargesPanel, ContainersTable, ShipmentProgressSummary, useOrder } from './order-parts';
import styles from './orders.module.css';

/** Order detail page (approved "Order detail" templates). */
export function OrderDetailScreen({ orderId }: { readonly orderId: string }) {
  const order = useOrder(orderId);

  if (order.isPending) {
    return (
      <div className="page-container">
        <p className="helper-text" role="status">
          Loading the order…
        </p>
      </div>
    );
  }
  if (order.isError) {
    return (
      <div className="page-container">
        <Notice
          message={{
            tone: 'error',
            text: describeApiError(order.error, 'The order could not be loaded'),
          }}
        />
        <Link href="/orders">Back to orders</Link>
      </div>
    );
  }

  return <OrderDetailView order={order.data} />;
}

function OrderDetailView({ order }: { readonly order: OrderDetail }) {
  const canManage = useHasPermission('orders.manage');
  const ids = {
    info: useId(),
    progress: useId(),
    containers: useId(),
    charges: useId(),
    history: useId(),
  };
  const completed = order.status === 'COMPLETED';
  // Shown in the header on desktop and after the last section on narrower screens.
  const editAction = !canManage ? null : completed || !order.editable.order ? (
    <button type="button" className={`button ${styles.editLocked}`} disabled>
      <LockIcon size={20} />
      Edit
    </button>
  ) : (
    <Link href={`/orders/${order.id}/edit`} className="button button-primary">
      Edit order
    </Link>
  );

  return (
    <div className="page-container">
      <nav aria-label="Breadcrumb" className={styles.breadcrumb}>
        <ol>
          <li>
            <Link href="/orders">Orders</Link>
          </li>
          <li aria-current="page">{order.orderNumber}</li>
        </ol>
      </nav>
      <header className={`${styles.formPageHeader} ${styles.detailHeader}`}>
        <div className={styles.titleRow}>
          <h1>Order {order.orderNumber}</h1>
          <OrderStatusBadge status={order.status} />
        </div>
        {editAction ? <div className={styles.editTop}>{editAction}</div> : null}
      </header>

      {completed ? (
        <p className={`${styles.banner} ${styles.bannerLocked}`}>
          <LockIcon size={28} />
          <span className={styles.bannerDivider} aria-hidden="true" />
          <strong>Completed order — shipment totals are locked.</strong>
        </p>
      ) : null}

      <div className={styles.detailLayout}>
        <div className={styles.detailMain}>
          <section className={styles.detailSection} aria-labelledby={ids.info}>
            <h2 id={ids.info} className={styles.sectionTitle}>
              Order information
            </h2>
            <dl className={styles.infoList}>
              <InfoRow label="Order Date" value={formatDate(order.orderDate)} />
              <InfoRow label="Customer" value={customerLabel(order.customer)} />
              <InfoRow label="Agent" value={agentLabel(order.agent)} />
              {categoryRows(order).map((row) => (
                <InfoRow key={row.label} label={row.label} value={row.value} />
              ))}
              <InfoRow label="Shipment type" value={SHIPMENT_TYPE_LABELS[order.shipmentType]} />
              <InfoRow label="Goods description" value={order.goodsDescription} />
              {order.bulk ? (
                <>
                  <InfoRow
                    label="Quantity"
                    value={`${formatDecimal(order.bulk.quantity, 0)} ${BULK_QUANTITY_UNIT_LABELS[order.bulk.quantityUnit]}`}
                  />
                  <InfoRow
                    label="Weight"
                    value={`${formatDecimal(order.bulk.weightTons, 0)} tons`}
                  />
                </>
              ) : null}
              <InfoRow label="Remarks" value={order.remarks ?? '—'} />
              <InfoRow
                label="Created"
                value={`${formatDateTime(order.createdAt)} by ${order.createdBy.displayName}`}
              />
              {order.version > 1 ? (
                <InfoRow
                  label="Last changed"
                  value={`${formatDateTime(order.updatedAt)} by ${order.updatedBy.displayName}`}
                />
              ) : null}
            </dl>
          </section>

          <section className={styles.detailSection} aria-labelledby={ids.progress}>
            <h2 id={ids.progress} className={styles.sectionTitle}>
              Shipment progress
            </h2>
            <ShipmentProgressSummary progress={order.progress} status={order.status} />
            <p className={styles.mutedText}>Shipped amounts are those of committed waybills.</p>
          </section>

          {order.shipmentType === 'CONTAINER' ? (
            <section className={styles.detailSection} aria-labelledby={ids.containers}>
              <h2 id={ids.containers} className={styles.sectionTitle}>
                Container details ({order.containers.length} of{' '}
                {(order.containerPlan?.planned20ft ?? 0) + (order.containerPlan?.planned40ft ?? 0)})
              </h2>
              <ContainersTable
                containers={order.containers}
                caption={`Containers of order ${order.orderNumber}`}
              />
            </section>
          ) : null}

          <div className={`${styles.detailSection} ${styles.detailRecords}`}>
            <OrderOperationsSection
              orderId={order.id}
              orderNumber={order.orderNumber}
              status={order.status}
            />
          </div>

          <div className={`${styles.detailSection} ${styles.detailRecords}`}>
            <OrderCostsSection orderId={order.id} orderNumber={order.orderNumber} />
          </div>

          <div className={`${styles.detailSection} ${styles.detailRecords}`}>
            <OrderWaybillsSection
              orderId={order.id}
              orderNumber={order.orderNumber}
              status={order.status}
            />
          </div>
        </div>

        <div className={styles.detailSide}>
          <div className={`${styles.detailSection} ${styles.detailCharges}`}>
            <ChargesPanel charges={order.charges} headingId={ids.charges} />
          </div>

          <section
            className={`${styles.detailSection} ${styles.detailHistory}`}
            aria-labelledby={ids.history}
          >
            <h2 id={ids.history} className={styles.sectionTitle}>
              Status history
            </h2>
            <ol className={styles.timeline}>
              {order.statusHistory.map((change, index) => (
                <li
                  key={`${change.toStatus}-${change.changedAt}`}
                  className={
                    index === order.statusHistory.length - 1 ? styles.timelineCurrent : undefined
                  }
                >
                  <span className={styles.timelineLabel}>
                    {ORDER_STATUS_LABELS[change.toStatus]}
                  </span>
                  <span className={styles.timelineMeta}>
                    {formatDateTime(change.changedAt)}
                    {change.changedBy ? ` · ${change.changedBy.displayName}` : ''}
                    {change.reason ? ` · ${change.reason}` : ''}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </div>

        {editAction ? <div className={styles.editBottom}>{editAction}</div> : null}
      </div>
    </div>
  );
}

function InfoRow({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className={styles.infoRow}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
