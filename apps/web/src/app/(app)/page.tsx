import Link from 'next/link';
import type { ReactNode } from 'react';

import {
  AlertCircleIcon,
  AlertTriangleIcon,
  ArrowRightIcon,
  ClockIcon,
  ContainerIcon,
  DocumentLinesIcon,
  FileIcon,
  PlusIcon,
  TruckIcon,
  UploadIcon,
  UserIcon,
} from '../../components/icons';
import { BUSINESS_TIME_ZONE } from '../../components/shell/app-shell';
import { createItemsFor, UNAVAILABLE_HINT } from '../../components/shell/navigation-items';
import { OrderStatusBadge } from '../../components/status-badge';
import { getServerSession } from '../../lib/api/server';
import { ORDER_STATUS_DISPLAY, ORDER_STATUS_ORDER } from '../../lib/order-status';
import styles from './dashboard.module.css';
import {
  type NextAction,
  PREVIEW_EXCEPTIONS,
  PREVIEW_ORDERS,
  PREVIEW_STATUS_COUNTS,
} from './dashboard-preview-data';

export const metadata = { title: 'Dashboard' };

const NEXT_ACTIONS: Readonly<
  Record<NextAction, { readonly label: string; readonly icon: ReactNode }>
> = {
  'create-waybill': { label: 'Create waybill', icon: <TruckIcon size={22} /> },
  'ship-remaining': { label: 'Ship remaining', icon: <TruckIcon size={22} /> },
  'upload-invoice': { label: 'Upload invoice attachment', icon: <UploadIcon size={22} /> },
  'review-documents': { label: 'Review documents', icon: <DocumentLinesIcon size={22} /> },
};

/**
 * Operations dashboard - layout only (approved templates for desktop, tablet
 * and mobile). Figures come from dashboard-preview-data.ts until the live
 * order queries are built in Phase 8; actions are shown but not yet active,
 * except "New order" (Phase 4) for users who may create orders.
 */
export default async function DashboardPage() {
  const session = await getServerSession();
  const canCreateOrder =
    session !== null && createItemsFor(session).some((item) => item.href === '/orders/new');
  const today = new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: BUSINESS_TIME_ZONE,
  }).format(new Date());

  return (
    <div className="page-container">
      <div className={styles.pageHeader}>
        <div>
          <h1>
            <span className={styles.titlePrefix}>Operations </span>Dashboard
          </h1>
          <p className={`helper-text ${styles.subtitleDescription}`}>
            Monitor incomplete orders, exceptions and next actions
          </p>
          <p className={`helper-text ${styles.subtitleDate}`}>{today}</p>
        </div>
        {canCreateOrder ? (
          <Link href="/orders/new" className={`button button-primary ${styles.newOrder}`}>
            <PlusIcon size={22} />
            New order
          </Link>
        ) : (
          <button
            type="button"
            className={`button button-primary ${styles.newOrder}`}
            aria-disabled="true"
            title="You cannot create orders with your current permissions"
          >
            <PlusIcon size={22} />
            New order
          </button>
        )}
      </div>

      <section className={`panel ${styles.statusSummary}`} aria-label="Orders by status">
        {ORDER_STATUS_ORDER.map((status) => (
          <div key={status} className={styles.statusCell}>
            <span className={styles.statusLabel}>{ORDER_STATUS_DISPLAY[status].label}</span>
            <span
              className={`status ${ORDER_STATUS_DISPLAY[status].className} ${styles.statusCount}`}
            >
              {PREVIEW_STATUS_COUNTS[status]}
            </span>
          </div>
        ))}
      </section>

      <div className={styles.grid}>
        <section aria-labelledby="attention-heading">
          <h2 id="attention-heading" className={styles.sectionHeading}>
            Orders needing attention
          </h2>

          {/* Desktop: table */}
          <div className={styles.tableWrapper}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">B/L / Order No.</th>
                  <th scope="col">Customer</th>
                  <th scope="col">Cargo / Container</th>
                  <th scope="col">Status</th>
                  <th scope="col">Last activity</th>
                  <th scope="col">Next action</th>
                </tr>
              </thead>
              <tbody>
                {PREVIEW_ORDERS.map((order, index) => (
                  <tr key={order.orderNumber} className={index === 0 ? 'is-selected' : undefined}>
                    <td className={styles.orderNumberCell}>
                      <span className={index === 0 ? styles.orderLink : undefined}>
                        {order.orderNumber}
                      </span>
                    </td>
                    <td>{order.customer}</td>
                    <td className={styles.cargoCell}>{order.cargo}</td>
                    <td>
                      <OrderStatusBadge status={order.status} />
                    </td>
                    <td className={styles.nowrap}>{order.lastActivity}</td>
                    <td>
                      <ActionButton action={order.nextAction} compact />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Tablet and mobile: cards */}
          <ul className={styles.orderList}>
            {PREVIEW_ORDERS.slice(0, 4).map((order, index) => (
              <li
                key={order.orderNumber}
                className={`${styles.orderCard}${index === 3 ? ` ${styles.hideOnMobile}` : ''}`}
              >
                <div className={styles.orderDetails}>
                  <p className={styles.orderLine}>
                    <FileIcon size={24} />
                    <span className={styles.orderLink}>{order.orderNumber}</span>
                  </p>
                  <p className={styles.orderLine}>
                    <UserIcon size={22} />
                    {order.customer}
                  </p>
                  <p className={styles.orderLine}>
                    <ContainerIcon size={22} />
                    {order.cargoShort}
                  </p>
                  <p className={styles.orderBadge}>
                    <OrderStatusBadge status={order.status} />
                  </p>
                  <p className={`${styles.orderLine} ${styles.orderAge}`}>
                    <ClockIcon size={22} />
                    {order.age}
                  </p>
                </div>
                <ActionButton action={order.nextAction} />
              </li>
            ))}
          </ul>

          <span className={styles.viewAll} aria-disabled="true" title={UNAVAILABLE_HINT}>
            View all active orders
            <ArrowRightIcon size={20} />
          </span>
        </section>

        <section className={styles.exceptions} aria-labelledby="exceptions-heading">
          <h2 id="exceptions-heading" className={styles.sectionHeading}>
            Operational exceptions
          </h2>
          <ul className={styles.exceptionList}>
            {PREVIEW_EXCEPTIONS.map((exception, index) => (
              <li
                key={`${exception.orderNumber}-${exception.title}`}
                className={`${styles.exception}${index === 3 ? ` ${styles.hideBelowDesktop}` : ''}`}
              >
                <span
                  className={
                    exception.severity === 'blocking' ? styles.iconBlocking : styles.iconAttention
                  }
                >
                  {exception.severity === 'blocking' ? (
                    <AlertCircleIcon size={28} />
                  ) : (
                    <AlertTriangleIcon size={28} />
                  )}
                </span>
                <div className={styles.exceptionBody}>
                  <p className={styles.exceptionTitle}>{exception.title}</p>
                  <p className={styles.exceptionMeta}>{exception.orderNumber}</p>
                  <p className={`${styles.exceptionMeta} ${styles.hideBelowDesktop}`}>
                    {exception.age}
                  </p>
                </div>
                <span
                  className={`status ${
                    exception.severity === 'blocking' ? 'status-danger' : 'status-warning'
                  } ${styles.severity}`}
                >
                  {exception.severity === 'blocking' ? 'Blocking' : 'Attention'}
                </span>
              </li>
            ))}
          </ul>
          <span className={styles.viewAll} aria-disabled="true" title={UNAVAILABLE_HINT}>
            View all exceptions
            <ArrowRightIcon size={20} />
          </span>
        </section>
      </div>
    </div>
  );
}

function ActionButton({
  action,
  compact = false,
}: {
  readonly action: NextAction;
  readonly compact?: boolean;
}) {
  const { label, icon } = NEXT_ACTIONS[action];
  const shortLabel = compact && action === 'upload-invoice' ? 'Upload invoice' : label;
  return (
    <button
      type="button"
      className={`button button-secondary ${compact ? styles.actionCompact : styles.action}`}
      aria-disabled="true"
      title={UNAVAILABLE_HINT}
    >
      {icon}
      <span>{shortLabel}</span>
    </button>
  );
}
