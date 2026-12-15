'use client';

import {
  acceptsWaybills,
  type OrderStatus,
  type WaybillSummary,
  WaybillSummarySchema,
} from '@lcs/contracts';
import Link from 'next/link';
import { useId } from 'react';

import { PlusIcon } from '../../../components/icons';
import { Notice } from '../../../components/records/notice';
import { useRecordList } from '../../../components/records/use-record-list';
import { describeApiError } from '../../../lib/api/form-errors';
import { formatDate } from '../../../lib/format';
import { useHasPermission, useSession } from '../../../lib/session/session-provider';
import { allocationText, WAYBILLS_PATH } from './waybill-display';
import { WaybillStatusBadge } from './waybill-parts';
import styles from './waybills.module.css';
import { ScrollArea } from '../../../components/records/scroll-area';

const MAX_ROWS = 100;

/**
 * The waybills of an order on its detail page (spec WB 04: shipment progress
 * comes from committed waybills). Shown when the waybills module is on and
 * the user may read waybills.
 */
export function OrderWaybillsSection({
  orderId,
  orderNumber,
  status,
}: {
  readonly orderId: string;
  readonly orderNumber: string;
  readonly status: OrderStatus;
}) {
  const session = useSession();
  const canView =
    session.modules.includes('waybills') && session.permissions.includes('waybills.view');
  if (!canView) return null;
  return <WaybillsTable orderId={orderId} orderNumber={orderNumber} status={status} />;
}

function WaybillsTable({
  orderId,
  orderNumber,
  status,
}: {
  readonly orderId: string;
  readonly orderNumber: string;
  readonly status: OrderStatus;
}) {
  const headingId = useId();
  const canManage = useHasPermission('waybills.manage');
  const waybills = useRecordList<WaybillSummary>({
    path: WAYBILLS_PATH,
    schema: WaybillSummarySchema,
    params: { orderId, sort: 'waybillNumber', order: 'asc' },
    page: 1,
    pageSize: MAX_ROWS,
    loadMore: false,
  });
  const total = waybills.total ?? 0;
  return (
    <section aria-labelledby={headingId}>
      <div className={styles.sectionHead}>
        <h2 id={headingId} className={styles.sectionTitle}>
          Waybills ({waybills.total === null ? '…' : String(total)})
        </h2>
        {canManage && acceptsWaybills(status) ? (
          <Link href={`/waybills/new?orderId=${orderId}`} className="button button-secondary">
            <PlusIcon size={20} />
            New waybill
          </Link>
        ) : null}
      </div>
      <Notice
        message={
          waybills.error
            ? {
                tone: 'error',
                text: describeApiError(waybills.error, 'The waybills could not be loaded'),
              }
            : null
        }
      />
      {total === 0 ? (
        <p className={styles.mutedText}>
          {waybills.fetching ? 'Loading…' : `Order ${orderNumber} has no waybills yet.`}
        </p>
      ) : (
        <ScrollArea className={styles.tableScroll}>
          <table className="data-table">
            <caption className="visually-hidden">Waybills of order {orderNumber}</caption>
            <thead>
              <tr>
                <th scope="col">Waybill No.</th>
                <th scope="col">Date</th>
                <th scope="col">Allocation</th>
                <th scope="col">Driver / Vehicle</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {waybills.items.map((waybill) => (
                <tr key={waybill.id}>
                  <td>
                    <Link href={`/waybills/${waybill.id}`}>{waybill.waybillNumber}</Link>
                  </td>
                  <td>{formatDate(waybill.waybillDate)}</td>
                  <td>{allocationText(waybill)}</td>
                  <td>
                    {waybill.driverName}, {waybill.vehiclePlate}
                  </td>
                  <td>
                    <WaybillStatusBadge status={waybill.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollArea>
      )}
    </section>
  );
}
